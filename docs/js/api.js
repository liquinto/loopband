// Everything the screens ask for: accounts, routes, walks, log and achievements.
// Data is kept in Supabase, where the access rules decide who can see what.
import { replay, streaks, ALL } from "./achievements.js";
import { SUPABASE_KEY, SUPABASE_URL } from "./config.js";
import * as geo from "./geo.js";
import * as services from "./services.js";
import { cut, review } from "./year.js";
import { outfit } from "./wardrobe.js";
import { advance, factor, headwind } from "./weather.js";
import { countryAt, spread } from "./world.js";

const db = globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const { STRETCH } = services;
const RETRY = 30000;  // ms to wait after a lookup failed
let me = null;        // {id, name, home, look}

export class LoggedOut extends Error {}

// ---------- plumbing ----------

/** The data of an answer, or an error that can be shown to the walker. */
async function ask(query) {
  const { data, error, status } = await query;
  if (!error) return data;
  if (status === 401) throw new LoggedOut("Log in again.");
  if (error.code === "P0001") throw new Error(error.message);  // written for the walker, in the migration
  console.warn(error);
  throw new Error(status ? "Something went wrong. Try again." : "Can't reach LoopBand. Check your internet connection.");
}

const one = async (query, missing) => {
  const row = await ask(query.maybeSingle());
  if (!row) throw new Error(missing);
  return row;
};

const file = name => { let found; return () => found ??= fetch(new URL(`../data/${name}.json`, import.meta.url)).then(r => { if (!r.ok) throw 0; return r.json(); })
  .catch(() => { found = undefined; throw new Error("Can't reach LoopBand. Check your internet connection."); }); };
const readyRoutes = file("routes"), readyCards = file("postcards"), readyLine = key => file(`routes/${key}`)();

const pad = n => String(n).padStart(2, "0");
const dateOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** The time on the walker's clock, with its offset. */
export function localTime(d = new Date()) {
  const offset = -d.getTimezoneOffset(), a = Math.abs(offset);
  return `${dateOf(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${offset < 0 ? "-" : "+"}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}
const shift = (d, days) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 12);

function number(value, what, low, high) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`Enter ${what} as a number.`);
  if (value < low || value > high) throw new Error(`Enter ${what} between ${low} and ${high}.`);
  return value;
}
function text(value, what, longest) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Enter ${what}.`);
  return value.trim().slice(0, longest);
}

// ---------- accounts ----------

async function loadMe() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) return me = null;
  const [profile, home] = await Promise.all([ask(db.from("profiles").select("id, name").eq("id", session.user.id).maybeSingle()), ask(db.rpc("my_home"))]);
  me = profile && { ...profile, email: session.user.email, home };
  if (!me) return me;
  addLandmarks();
  await recall([LOOK, STARS]).catch(() => {});
  me.look = outfit(known.get(LOOK));
  return me;
}

export async function start() {
  try { return await loadMe(); }
  catch (e) { if (e instanceof LoggedOut) { await db.auth.signOut({ scope: "local" }); return null; } throw e; }
}

export async function logIn(email, password) {
  const { error } = await db.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(error.code === "invalid_credentials" ? "That e-mail address and password don't match."
    : error.status === 429 ? "Too many tries. Wait a few minutes and try again."
    : error.status ? error.message : "Can't reach LoopBand. Check your internet connection.");
  return loadMe();
}

/** Asks one of our own functions at Supabase, for things that need no login. */
async function send(name, body) {
  let r;
  try { r = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, { method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY }, body: JSON.stringify(body) }); }
  catch { throw new Error("Can't reach LoopBand. Check your internet connection."); }
  const answer = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(answer.error || "Something went wrong. Try again.");
}
export async function signUp(name, email, password) {
  await send("signup", { name, email, password });
  return logIn(email, password);
}

/** Sets a new password with a recovery code. The code is used up afterwards. */
export async function recover(email, code, password) {
  await send("reset", { email, code, password });
  return logIn(email, password);
}
/** Makes a new recovery code. It can't be shown again later; an older one stops working. */
export const newRecoveryCode = async () => (await ask(db.rpc("new_recovery_code"))).match(/.{4}/g).join("-");
export const hasRecoveryCode = () => ask(db.rpc("has_recovery_code"));

export async function logOut() {
  await db.auth.signOut({ scope: "local" });
  forget();
}
function forget() { me = null; points.clear(); known.clear(); failed.clear(); }

export async function changePassword(password) {
  if (password.length < 8) throw new Error("Choose a password of at least 8 characters.");
  const { error } = await db.auth.updateUser({ password });
  if (error) throw new Error(error.message);
}

export const home = () => me.home;
export const look = () => me.look;
export async function joinHome(code) { await ask(db.rpc("join_home", { home_code: code })); await loadMe(); }
export async function leaveHome() { await ask(db.rpc("leave_home")); await loadMe(); }

/** Null removes the key. */
export async function saveStreetKey(key) {
  if (key !== null) {
    key = text(key, "the key", 300);
    if (!/^[\x21-\x7e]+$/.test(key)) throw new Error("This doesn't look like a key. Copy the client token from Mapillary.");
    await services.testStreetKey(key);
  }
  await ask(db.rpc("set_street_key", { new_key: key }));
  me.home = await ask(db.rpc("my_home"));
}

/** Takes the file that tools/bring_along.py makes from the LoopBand on the Mac. */
export async function bringAlong(old) {
  if (old?.format !== "loopband-1" || !Array.isArray(old.routes) || !Array.isArray(old.walks)) throw new Error("This isn't a file from the old LoopBand.");
  const result = await ask(db.rpc("bring_along", { old: { routes: old.routes, walks: old.walks } }));
  if (old.goal_km) await setGoal(old.goal_km).catch(console.warn);
  if (old.street_key && !me.home.street_key) await saveStreetKey(old.street_key).catch(console.warn);  // can be added by hand too
  addLandmarks();
  return result;
}

export async function setGoal(km) {
  if (km !== null) number(km, "your goal in km", 1, 500);
  await ask(db.from("profiles").update({ goal_km: km }).eq("id", me.id));
}

/** What your walker wears. Kept with the lookups, so it is the same on all your devices. */
const LOOK = "look";
export async function wear(look) {
  look = outfit(look);
  await remember([[LOOK, look]]);
  me.look = look;
}

/** The stars you gave to routes, as {key: 1 to 5}. Kept with the lookups too. */
const STARS = "stars";
/** Everyone's ready-made route has the same key; a route you planned has its own. */
export const starKey = r => r.ready_key ?? `own-${r.id}`;
export const starsOf = key => { const n = known.get(STARS)?.[key]; return Number.isInteger(n) && n > 0 && n < 6 ? n : 0; };
export async function giveStars(key, n) {
  const now = await ask(db.from("lookups").select("value").eq("key", STARS).maybeSingle());  // you may have given some on another device
  const { [key]: old, ...others } = now?.value ?? {};
  await remember([[STARS, n ? { ...others, [key]: n } : others]]);
}

// ---------- what was looked up before ----------

const known = new Map(), busy = new Set(), failed = new Map();

/** Fills known with what the database has for these keys. */
async function recall(keys) {
  const missing = keys.filter(k => !known.has(k));
  for (let i = 0; i < missing.length; i += 40) {
    for (const row of await ask(db.from("lookups").select("key, value").in("key", missing.slice(i, i + 40)))) known.set(row.key, row.value);
  }
}
async function remember(entries) {
  for (const [key, value] of entries) known.set(key, value);
  if (entries.length) await ask(db.from("lookups").upsert(entries.map(([key, value]) => ({ user_id: me.id, key, value }))));
}

/** The part of a route that belongs to one question, as [lat, lon, km] points. */
export function stretch(line, n) {
  const low = n * STRETCH, high = Math.min((n + 1) * STRETCH, line.at(-1)[2]);
  return [[...geo.position(line, low), low], ...line.filter(p => low < p[2] && p[2] < high), [...geo.position(line, high), high]];
}
async function keyOf(part) {
  const bytes = new TextEncoder().encode(part.map(p => `${p[0].toFixed(4)},${p[1].toFixed(4)}`).join());
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).slice(0, 12), b => b.toString(16).padStart(2, "0")).join("");
}

/** Knows something about every stretch of route. Answers at once with what is known, and looks up the
 *  rest in the background. find(stretch) does the slow work and gives a list. */
async function stretches(kind, line, wanted, find) {
  const last = Math.floor(Math.max(0, line.at(-1)[2] - 1e-6) / STRETCH), parts = new Map();
  for (const n of wanted) if (n >= 0 && n <= last) { const part = stretch(line, n); parts.set(`${kind}:${await keyOf(part)}`, [part, n * STRETCH]); }
  await recall([...parts.keys()]);
  const todo = [...parts].filter(([k]) => !known.has(k));
  const now = todo.filter(([k]) => !busy.has(k) && Date.now() - (failed.get(k) ?? 0) > RETRY);
  now.forEach(([k]) => busy.add(k));
  (async () => {
    for (const [key, [part]] of now) {
      try { await remember([[key, await find(part)]]); }
      catch (e) { failed.set(key, Date.now()); console.warn("Lookup:", e.message); }
      finally { busy.delete(key); }
    }
  })();
  const found = [...parts.keys()].flatMap(k => known.get(k) ?? []);
  return [found.sort((a, b) => a.km - b.km), todo.length > 0];
}
const nearby = km => { const n = Math.floor(km / STRETCH); return [n, n + 1, n - 1]; };

/** {article: card} for landmarks: from the ready-made ones, from before, or from Wikipedia now. */
async function cardsFor(articles) {
  const ready = await readyCards(), others = [...new Set(articles)].filter(a => a && !ready[a]);
  await recall(others.map(a => `card:${a}`));
  const missing = others.filter(a => !known.has(`card:${a}`));
  if (missing.length) {  // for example on a route that someone else planned
    const cards = await services.fetchCards(missing).catch(() => null);
    if (cards) await remember(missing.map(a => [`card:${a}`, cards[a] ?? null])).catch(() => {});
  }
  return a => ready[a] ?? known.get(`card:${a}`) ?? null;
}
async function withTexts(list) {
  const card = await cardsFor(list.map(c => c.article));
  return list.map(c => { const found = card(c.article); return found && { ...c, ...found }; }).filter(Boolean);
}

// ---------- routes ----------

const WALK = "id, route_id, at, source, belt_km, minutes, from_km, to_km, headwind, weather";
const SUMMARY = "id, start_name, end_name, total_km, at_km, near, created_at, completed_at, title, emoji, ready_key, use_weather, stops, party";
export const GONE = "This route doesn't exist any more.";
const points = new Map();  // the lines of routes; they never change

async function pointsOf(id) {
  if (!points.has(id)) points.set(id, (await one(db.from("routes").select("points").eq("id", id).is("deleted_at", null), GONE)).points);
  return points.get(id);
}
const routeRow = id => one(db.from("routes").select(SUMMARY).eq("id", id).is("deleted_at", null), GONE);

/** Landmarks as [name, km, Wikipedia article or null]. */
const stopsOf = (r, ready) => ready.find(q => q.key === r.ready_key)?.stops ?? r.stops ?? [];
const summary = (r, ready) => ({ ...r, stops: stopsOf(r, ready).map(s => s.slice(0, 2)), photo: ready.find(q => q.key === r.ready_key)?.photo ?? null, together: Boolean(r.party) });

export async function listRoutes() {
  const [rows, ready] = await Promise.all([
    ask(db.from("routes").select(`${SUMMARY}, walks(id)`).is("deleted_at", null).order("id", { ascending: false })
      .order("id", { referencedTable: "walks", ascending: false }).limit(1, { referencedTable: "walks" })), readyRoutes()]);
  const last = r => r.walks[0]?.id ?? 0;
  rows.sort((a, b) => Boolean(a.completed_at) - Boolean(b.completed_at) || (b.completed_at ?? "").localeCompare(a.completed_at ?? "") || last(b) - last(a) || b.id - a.id);
  return rows.map(r => summary(r, ready));
}

export const listReady = readyRoutes;

export const findPlaces = query => services.findPlaces(text(query, "a place", 200));

export async function planRoute({ start: a, end: b }) {
  const line = await services.walkingRoute(a, b);
  return { points: line, total_km: line.at(-1)[2] };
}

export async function addReady(key) {
  const [ready, line] = await Promise.all([readyRoutes(), readyLine(key)]), r = ready.find(q => q.key === key), first = r.stops[0][0];
  return addRoute({ points: line, title: r.title, ready_key: key, start_name: first, end_name: r.stops.at(-1)[0] });
}
export async function addPlanned({ start: a, end: b, title, use_weather }) {
  const line = await services.walkingRoute(a, b);
  const id = await addRoute({ points: line, title: title ? text(title, "a name", 60) : null, use_weather, start_name: text(a.name, "a place name", 100), end_name: text(b.name, "a place name", 100) });
  addLandmarks();
  return id;
}
const addRoute = async r => (await one(db.from("routes").insert({ ...r, total_km: r.points.at(-1)[2], near: r.start_name }).select("id"), GONE)).id;

let finding = false;
/** Look up landmarks for planned routes that have none yet. Slow, so it runs in the background. */
async function addLandmarks() {
  if (finding) return;
  finding = true;
  try {
    const rows = await ask(db.from("routes").select("id, start_name, end_name").is("stops", null).is("ready_key", null).is("deleted_at", null).is("completed_at", null));
    for (const r of rows) {
      const [stops, cards] = await services.findLandmarks(await pointsOf(r.id), r.start_name, r.end_name);
      await remember(Object.entries(cards).map(([title, card]) => [`card:${title}`, card]));
      await ask(db.from("routes").update({ stops }).eq("id", r.id));
    }
  } catch (e) { console.warn("No landmarks yet:", e.message); }  // the next visit tries again
  finally { finding = false; }
}

export const renameRoute = (id, title) => ask(db.from("routes").update({ title: text(title, "a name", 60) }).eq("id", id));
export const deleteRoute = id => ask(db.from("routes").update({ deleted_at: new Date().toISOString() }).eq("id", id));

export async function getRoute(id) {
  const [row, line, walks, ready] = await Promise.all([routeRow(id), pointsOf(id), ask(db.from("walks").select(WALK).eq("route_id", id).order("id", { ascending: false })), readyRoutes()]);
  return { ...summary(row, ready), points: line, walks };
}

/** Weather where you are on the route, and what it does to your pace. */
export async function conditions(route) {
  const direction = geo.heading(route.points, route.at_km), weather = await services.currentWeather(geo.position(route.points, route.at_km));
  return { weather, heading: direction, headwind: weather ? headwind(weather, direction) : null, factor: route.use_weather ? factor(weather, direction) : 1 };
}

/** The nearest place name. Separate, because looking it up can be slow. */
export async function nearPlace(route) {
  if (route.near) return route.near;
  const name = await services.placeNear(...geo.position(route.points, route.at_km));
  if (name) await ask(db.from("routes").update({ near: name }).eq("id", route.id).eq("at_km", route.at_km));
  return name;
}

// ---------- what is around you ----------

export async function surroundings(route, km) {
  const [found, pending] = await stretches("around", route.points, nearby(km), services.findAround);
  // Two stretches can both know the same place, at slightly different spots.
  return { places: [...new Map(found.map(p => [(p.name ?? p.id).toLowerCase(), p])).values()], pending };
}

/** Stories with their texts, and the landmarks of the route itself among them. */
async function told(route, found, low, high) {
  const stops = stopsOf(await routeRow(route.id), await readyRoutes()).filter(([, , article]) => article).map(([name, km, article]) => {
    const [lat, lon] = geo.position(route.points, km);
    return { article, name, km, lat, lon, landmark: true };
  }).filter(s => s.km >= low && s.km <= high);
  const landmarks = await withTexts(stops), once = new Map();
  for (const s of [...landmarks, ...found]) if (s.km >= low && s.km <= high && s.photo && s.story && !once.has(s.article)) once.set(s.article, s);
  return [...once.values()].sort((a, b) => a.km - b.km);
}
const storyKind = () => `stories-${services.language()}`;
const findStories = part => services.findStories(part, ["en", services.language()]);

/** What to tell about in the next few kilometres. */
export async function upcoming(route, km) {
  const [found, pending] = await stretches(storyKind(), route.points, nearby(km), findStories);
  return { stories: await told(route, found, km - 0.1, km + 2 * STRETCH), pending };
}
/** What you passed on the part you walked, the latest kilometres first. */
export async function passed(route, low, high) {
  const last = Math.floor(high / STRETCH), wanted = [];
  for (let n = last; n >= Math.max(Math.floor(low / STRETCH), last - 9); n--) wanted.push(n);
  const [found, pending] = await stretches(storyKind(), route.points, wanted, findStories);
  return { stories: (await told(route, found, low, high)).reverse(), pending };
}

export const streetName = (route, km) => services.streetNear(...geo.position(route.points, km));

/** Photo and text for a place on the map, or null. */
export async function article({ name, lat, lon }) {
  if (/[|#<>[\]{}]/.test(name)) return null;
  const key = `place:${name.slice(0, 200)}@${lat.toFixed(3)},${lon.toFixed(3)}`;
  await recall([key]);
  if (!known.has(key)) await remember([[key, await services.findArticle(name, [lat, lon], ["en", services.language()]) ?? {}]]);  // also remember that there is nothing
  const card = known.get(key);
  return card.link ? card : null;
}

export async function streetPhoto(route, km) {
  if (!me.home.street_key) return { ready: false, photo: null };
  return { ready: true, photo: await services.streetPhoto(me.home.street_key, geo.position(route.points, km), geo.heading(route.points, km, 0.03)) };
}

// ---------- walks ----------

/** All walks, oldest first. */
async function history() {
  const rows = [], size = 1000;
  for (let from = 0; ; from += size) {
    const part = await ask(db.from("walks").select(`${WALK}, route:routes(start_name, end_name, title, emoji, total_km, deleted_at, stops, ready_key)`).order("id").range(from, from + size - 1));
    rows.push(...part);
    if (part.length < size) break;
  }
  const ready = await readyRoutes();
  const plans = new Map(ready.map(r => [r.key, r]));
  const walks = rows.map(({ route: r, ...w }) => ({ ...w, stops: stopsOf(r, ready), ready_key: r.ready_key, kind: plans.get(r.ready_key)?.kind ?? null, countries: plans.get(r.ready_key)?.countries ?? null, spread: spread(plans.get(r.ready_key)?.countries, w.from_km, w.to_km), place: r.title || `${r.start_name} to ${r.end_name}`, line: w.route_id, route_id: r.deleted_at ? null : w.route_id,
    start_name: r.start_name, end_name: r.end_name, title: r.title, emoji: r.emoji, arrived: w.to_km >= r.total_km, route_total: r.total_km }));
  return { walks, cards: collected(walks) };
}

/** Postcards earned, oldest first. Each landmark counts once. Also writes card_titles into every walk. */
export function collected(walks) {
  const got = new Map();
  for (const w of walks) {
    w.card_titles = [];
    for (const [name, at, title] of w.stops) {
      const reached = (w.from_km < at && at <= w.to_km + 1e-6) || (at === 0 && w.from_km === 0);
      if (title && reached && !got.has(title)) {
        got.set(title, { article: title, name, at: w.at, place: w.place, country: countryAt(w.countries, at) });
        w.card_titles.push(title);
      }
    }
  }
  return [...got.values()];
}

/** Move along the route. The same walk sent twice counts once. */
export async function saveWalk(id, { client_id, km, minutes, source }) {
  number(km, "the distance in km", 0.01, 100);
  if (minutes !== null) number(minutes, "the time in minutes", 0, 1440);
  const line = await pointsOf(id);
  for (let attempt = 0; attempt < 3; attempt++) {
    const route = await routeRow(id);
    const weather = route.use_weather && !route.completed_at ? await services.currentWeather(geo.position(line, route.at_km)) : null;
    const [to, wind] = advance(line, route.at_km, km, weather);
    const [before, wins] = await Promise.all([history(), won()]);
    const saved = await ask(db.rpc("save_walk", { route: id, walk: { client_id, at: localTime(), source, belt_km: km, minutes, from_km: route.at_km, to_km: to, headwind: wind, weather } }));
    if (saved.moved) continue;  // another device saved a walk just now
    if (saved.again) return { walk: saved.walk, arrived: saved.walk.to_km >= route.total_km, earned: [], items: [], postcards: [], races: [] };
    // The walk is safe now. What it earned is a nicety, so don't fail on that.
    const result = { walk: saved.walk, arrived: saved.walk.to_km >= route.total_km, earned: [], items: [], postcards: [], races: [] };
    try {
      const [after, now] = await Promise.all([history(), won()]), old = replay(before.walks, wins), latest = replay(after.walks, now), cards = new Set(before.cards.map(c => c.article));
      result.races = now.list.filter(r => !wins.list.some(q => q.id === r.id));
      const fresh = what => latest[what].filter((a, i) => a.earned_at && !old[what][i].earned_at);
      result.earned = fresh("achievements");
      result.items = fresh("items");
      result.postcards = await withTexts(after.cards.filter(c => !cards.has(c.article)));
    } catch (e) { console.warn(e); }
    return result;
  }
  throw new Error("Another device is saving walks on this route. Try again.");
}

export const undoWalk = (id, walk) => ask(db.rpc("undo_walk", { route: id, walk }));

export async function getLog() {
  const { walks } = await history(), sum = f => walks.reduce((total, w) => total + f(w), 0);
  return { walks: walks.reverse(), total_km: sum(w => w.belt_km), total_minutes: sum(w => w.minutes ?? 0), completed: sum(w => w.arrived ? 1 : 0) };
}

/** {article: country} for the postcards of all ready-made routes. */
async function cardCountries() {
  const all = new Map();
  for (const r of await readyRoutes()) for (const [, at, article] of r.stops) if (!all.has(article)) all.set(article, countryAt(r.countries, at));
  return all;
}

export async function collection() {
  const [{ walks, cards }, wins, all, ready] = await Promise.all([history(), won(), cardCountries(), readyRoutes()]), perCountry = new Map();
  for (const code of all.values()) perCountry.set(code, (perCountry.get(code) ?? 0) + 1);
  return { ...replay(walks, wins), postcards: (await withTexts(cards)).reverse(), perCountry, card_count: all.size, titles: new Map(ready.map(r => [r.key, r.title])), look: me.look };
}

export async function dashboard() {
  const now = new Date(), today = dateOf(now), monday = shift(now, -((now.getDay() + 6) % 7)), week = n => shift(monday, -7 * n);
  const [{ walks, cards }, profile, routes, people, challenges, safe] = await Promise.all([history(), one(db.from("profiles").select("goal_km").eq("id", me.id), "Log in first."), listRoutes(),
    ask(db.rpc("home_people", { monday: dateOf(monday) })), getChallenges(), hasRecoveryCode().catch(() => true)]);
  const byDay = new Map();
  for (const w of walks) byDay.set(w.at.slice(0, 10), (byDay.get(w.at.slice(0, 10)) ?? 0) + w.belt_km);
  const since = (start, end) => [...byDay].reduce((sum, [d, km]) => d >= dateOf(start) && (!end || d < dateOf(end)) ? sum + km : sum, 0);
  const [streak, best] = streaks([...byDay.keys()], today), earned = replay(walks, wonBy(challenges)).achievements.filter(a => a.earned_at);
  const recent = now.getMonth() === 11 ? now.getFullYear() : now.getMonth() === 0 ? now.getFullYear() - 1 : null;  // around New Year
  const span = n => Array.from({ length: n }, (_, i) => n - 1 - i);
  return {
    week_km: since(monday), last_week_km: since(week(1), monday), month_km: since(new Date(now.getFullYear(), now.getMonth(), 1)),
    total_km: walks.reduce((sum, w) => sum + w.belt_km, 0), minutes: walks.reduce((sum, w) => sum + (w.minutes ?? 0), 0),
    goal_km: profile.goal_km, days_left: 7 - (now.getDay() + 6) % 7, streak, best_streak: best, route: routes.find(r => !r.completed_at) ?? null, postcard_count: cards.length,
    days: span(14).map(i => dateOf(shift(now, -i))).map(date => ({ date, km: byDay.get(date) ?? 0 })),
    weeks: span(12).map(i => ({ date: dateOf(week(i)), km: since(week(i), week(i - 1)) })),
    people, challenges, safe, last_week: challenges.weeks.filter(w => w.week === dateOf(week(1))),
    review: recent && walks.some(w => w.at.startsWith(`${recent}-`)) ? recent : null,
    earned: earned.sort((a, b) => b.earned_at.localeCompare(a.earned_at)).slice(0, 4), earned_count: earned.length, achievement_count: ALL.length,
  };
}

/** The numbers of a year and the lines of its routes, also of the ones you deleted since. */
export async function yearOf(year) {
  const { walks, cards } = await history(), result = review(walks, year, cards), lines = new Map(), missing = [];
  for (const { line } of result.routes) points.has(line) ? lines.set(line, points.get(line)) : missing.push(line);
  for (let i = 0; i < missing.length; i += 10) {
    for (const r of await ask(db.from("routes").select("id, points").in("id", missing.slice(i, i + 10)))) lines.set(r.id, r.points);
  }
  return { ...result, lines, years: [...new Set(walks.map(w => Number(w.at.slice(0, 4))))].sort((a, b) => b - a) };
}

// ---------- challenges at home ----------

/** The winners of past weeks and all races. Extra, so a failure leaves them out. */
export async function getChallenges() {
  try { return await ask(db.rpc("challenges", { today: dateOf(new Date()) })); }
  catch (e) { if (e instanceof LoggedOut) throw e; console.warn("Challenges:", e.message); return { weeks: [], races: [] }; }
}
/** What you won yourself. A week is won on the Monday after it. */
function wonBy({ weeks, races }) {
  const list = races.filter(r => r.people.length > 1 && r.people[0].me && r.people[0].finished_at);
  return { list, races: list.map(r => localTime(new Date(r.people[0].finished_at))),
    weeks: weeks.filter(w => w.me).map(w => localTime(new Date(...w.week.split("-").map((v, i) => i === 1 ? v - 1 : i === 2 ? Number(v) + 7 : Number(v))))) };
}
const won = async () => wonBy(await getChallenges());

export const startRace = km => ask(db.rpc("start_race", { target: number(km, "the distance in km", 1, 500) }));
export const raceTo = (id, place, km) => ask(db.rpc("start_place_race", { route: id, place, km }));
export const cancelRace = id => ask(db.rpc("cancel_race", { which: id }));

// ---------- walking together ----------

/** Let the others at home join this route, or leave the group. */
export async function setTogether(route, on) {
  const party = on ? route.party ?? crypto.randomUUID() : null;
  await ask(db.from("routes").update({ party, live_at_km: null, live_seen: null }).eq("id", route.id));
}
/** Routes that others at home opened and you're not walking yet. */
export async function groups() {
  const found = new Map();
  for (const { walker, at_km, points: line, ...r } of await ask(db.rpc("joinable"))) {
    if (!found.has(r.party)) found.set(r.party, { ...r, walkers: [], shape: geo.shape(line) });
    found.get(r.party).walkers.push({ name: walker, at_km });
  }
  return [...found.values()];
}
export const joinGroup = party => ask(db.rpc("join_party", { which: party }));
export const companions = id => ask(db.rpc("companions", { route: id }));
/** Tell the others where you are right now; null when you stop. The database reads "now" as its own time. */
export const showLive = (id, km) => ask(db.from("routes").update({ live_at_km: km, live_seen: km === null ? null : "now" }).eq("id", id));

// ---------- the social page ----------

/** Landmarks of a route that send a postcard, between two distances. */
const cardsBetween = (stops, from, to) => stops.filter(([, at, article]) => article && ((from < at && at <= to + 1e-6) || (at === 0 && from === 0))).map(([name, km, article]) => ({ name, km, article }));

/** One of your walks with all you can share of it. */
export async function shareable(id) {
  const [w, ready] = await Promise.all([one(db.from("walks").select(`${WALK}, route:routes(start_name, end_name, title, emoji, stops, ready_key, points)`).eq("id", id), "This walk doesn't exist any more."), readyRoutes()]);
  const { route: r, ...walk } = w;
  return { ...walk, place: r.title || `${r.start_name} to ${r.end_name}`, emoji: r.emoji, points: r.points, cards: cardsBetween(stopsOf(r, ready), w.from_km, w.to_km) };
}
/** The line of a part of a walk, simple enough to send along. */
export function partOf(points, from, to) {
  let line = cut(points, from, to).map(p => [...p, 0]), tolerance = (to - from) / 1000;
  while (line.length > 200) { line = geo.simplify(line, tolerance); tolerance *= 1.5; }
  return line.map(p => p.slice(0, 2));
}
export const shareWalk = (walk, from, to, note, cards) => ask(db.rpc("share_walk", { walk: walk.id, from_km: from, to_km: to, note, line: partOf(walk.points, from, to), cards: cards.map(({ name, article }) => ({ name, article })) }));

/** Posts, newest first. Without before you get the newest ones. */
export async function feed(before = null) {
  const posts = await ask(db.rpc("feed", { before })), lands = await cardCountries().catch(() => new Map()), card = await cardsFor(posts.flatMap(p => p.cards.map(c => c.article))).catch(() => () => null);
  return posts.map(p => ({ ...p, cards: p.cards.map(c => ({ ...card(c.article), ...c, country: lands.get(c.article) ?? null })) }));
}
export const deletePost = post => ask(db.rpc("delete_post", { post }));
export const cheer = (post, yes) => ask(db.rpc("cheer", { post, yes }));
export const addComment = (post, words) => ask(db.rpc("add_comment", { post, words }));
export const deleteComment = comment => ask(db.rpc("delete_comment", { comment }));
export const socialNews = () => ask(db.rpc("social_news"));
export const friends = () => ask(db.rpc("my_friends"));
export const addFriend = code => ask(db.rpc("add_friend", { code }));
export const removeFriend = who => ask(db.rpc("remove_friend", { who }));
export const newFriendCode = () => ask(db.rpc("new_friend_code"));
