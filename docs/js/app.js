import { SETS } from "./achievements.js";
import * as api from "./api.js";
import { can3d, drawRoute, flatView, heading, icon, makeMap, offset, pointAt, walkView } from "./maps.js";
import { clockText, scene } from "./sky.js";
import { hasBluetooth, Treadmill } from "./treadmill.js";
import { SLOTS, drawFace, drawWalker, wearing } from "./wardrobe.js";
import { colours, continentOf, continents, countryName, flag } from "./world.js";
import { drawMap, picture } from "./year.js";

const main = document.querySelector("#main");
const top_ = document.querySelector("#top");
let user = null;     // {id, name, email}
let cleanup = [];   // things to stop when leaving a screen
let screen = 0;     // goes up at every navigation, so late answers are ignored

// ---------- helpers ----------

/** Make an element. Text is always set as text, never as HTML. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false));
  return el;
}

const fmt = (n, digits = 1) => n.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const km = n => `${fmt(n, n >= 100 ? 0 : n < 10 ? 2 : 1)} km`;
const duration = min => min >= 60 ? `${Math.floor(min / 60)} h ${Math.round(min % 60)} min` : `${Math.round(min)} min`;
const day = iso => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, "0")).join("");

let toastTimer;
function toast(message) {
  const el = document.querySelector("#toast");
  el.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.textContent = ""; }, 6000);
}

/** Run something for a button: block double clicks and show what went wrong. */
async function busy(button, error, work) {
  button.disabled = true;
  if (error) error.textContent = "";
  try { return await work(); }
  catch (e) {
    if (e instanceof api.LoggedOut) return signedOut();
    error ? error.textContent = e.message : toast(e.message);
  }
  finally { button.disabled = false; }
}

/** The session ended, for example because the password was changed on another device. */
function signedOut() {
  document.querySelectorAll("dialog").forEach(d => d.close());
  belt?.treadmill.end();  // the walk itself stays on this device until you log in again
  belt = null;
  user = null;
  go();
}

/** A row of choices, of which one is on. options: [[value, text], …]. */
function choices(options, chosen, pick) {
  const row = h("div", { class: "choices" }, options.map(([value, text]) => h("button", { type: "button", class: "small", "aria-pressed": String(value === chosen), onclick: e => {
    for (const b of row.children) b.setAttribute("aria-pressed", String(b === e.currentTarget));
    row.scrollTo({ left: e.currentTarget.offsetLeft - row.offsetLeft - 60, behavior: "smooth" });  // a phone may show only a few
    pick(value);
  } }, text)));
  return row;
}

/** The walker in someone's clothes. drawWalker gives only our own drawings, never text from elsewhere. */
function walkerPicture(look, label = null) {
  const el = h("div", { class: "figure" });
  el.innerHTML = drawWalker(look, true);
  if (label) { el.setAttribute("role", "img"); el.setAttribute("aria-label", label); }
  return el;
}

/** Someone's profile picture: their walker's face. Press it to see all they wear. */
function face(name, look) {
  const el = h("button", { type: "button", class: "face", "aria-label": `See what ${name} is wearing`, onclick: () => {
    const things = wearing(look), d = openDialog(h("h2", {}, name), h("div", { class: "mirror" }, walkerPicture(look, `The walker of ${name}, seen from behind`)),
      h("p", {}, things.length > 1 ? `${things.slice(0, -1).join(", ")} and ${things.at(-1)}` : things.join("")), h("div", {}, h("button", { type: "button", class: "main", onclick: () => d.close() }, "Close")));
  } });
  el.innerHTML = drawFace(look);
  return el;
}

const errorLine = () => h("p", { class: "error", role: "alert" });

function openDialog(...content) {
  const d = h("dialog", {}, h("div", { class: "stack" }, ...content));
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}

function confirmDialog(title, text, action, work) {
  const error = errorLine();
  const yes = h("button", { type: "button", class: "danger", onclick: () => busy(yes, error, async () => { await work(); d.close(); }) }, action);
  const d = openDialog(h("h2", {}, title), h("p", {}, text), error,
    h("div", { class: "row" }, yes, h("button", { type: "button", class: "quiet", onclick: () => d.close() }, "Cancel")));
}

const track = share => {
  const bar = h("i");
  bar.style.width = `${Math.min(100, share * 100)}%`;
  return h("div", { class: "track" }, bar);
};

// ---------- a walk in progress, kept on this device ----------

const liveKey = route => `walk:${user.id}:${route}`;
const live = {
  get(route) { try { return JSON.parse(localStorage.getItem(liveKey(route))); } catch { return null; } },
  set(route, w) { localStorage.setItem(liveKey(route), JSON.stringify(w)); },
  clear(route) { localStorage.removeItem(liveKey(route)); },
  start: () => ({ id: newId(), km: 0, ms: 0, speed: Number(localStorage.getItem("speed")) || 4, since: Date.now() }),
  /** Totals so far. Uses the clock, so a locked phone doesn't lose distance. */
  now(w) {
    const ms = w.since ? Math.max(0, Date.now() - w.since) : 0;
    return { km: w.km + w.speed * ms / 3.6e6, ms: w.ms + ms };
  },
  /** Bank the totals so far, then change speed or pause. */
  change(w, { speed = w.speed, running = Boolean(w.since) }) {
    return { ...w, ...live.now(w), speed, since: running ? Date.now() : null };
  },
};

// ---------- the walk that the treadmill counts ----------

// Kept while you look at other screens, and on this device in case the page closes.
let belt = null;  // {route, id, treadmill}
const beltKey = () => `belt:${user.id}`;
const storedBelt = () => { try { return JSON.parse(localStorage.getItem(beltKey())); } catch { return null; } };
const keepBelt = () => localStorage.setItem(beltKey(), JSON.stringify({ route: belt.route, id: belt.id, counter: belt.treadmill.counter }));
function letGo() {
  belt?.treadmill.end();
  belt = null;
  localStorage.removeItem(beltKey());
}
/** Is there a treadmill walk on this route? After a reload you have to connect again. */
function pickUpBelt(route) {
  if (belt) return belt.route === route;
  const old = storedBelt();
  if (old?.route !== route) return false;
  belt = { route, id: old.id, treadmill: new Treadmill() };
  belt.treadmill.begin(old.counter);
  return true;
}
const onIphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const inSafari = () => !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo|Brave/.test(navigator.userAgent);
const fromHomeScreen = () => navigator.standalone === true;  // a page opened from an icon gets no extensions
/** beacio is an extension for Safari that adds Bluetooth. It leaves these marks on a page. */
const hasBeacio = () => Boolean(navigator.beacio?.__beacio || globalThis.__beacio || document.documentElement.dataset.beacioInstalled || document.documentElement.dataset.beacioExtension);

/** Why no treadmill was chosen. Empty when someone just closed the list. */
function chooseProblem(e) {
  if (e.name !== "NotFoundError") return `Bluetooth didn't work: ${e.message}`;
  return hasBeacio() ? "No treadmill chosen. Did you get no list? Tap the menu button next to Safari's address bar, choose beacio and then Enable Web Bluetooth. After that, press Connect treadmill again." : "";
}

/** Call back once Bluetooth is there: an extension can add it a moment after the page has loaded. */
function whenBluetooth(work) {
  const look = setInterval(() => { if (hasBluetooth()) { clearInterval(look); work(); } }, 400);
  return () => clearInterval(look);
}

const outside = (href, text, kind = "") => h("a", { ...kind && { class: kind }, href, target: "_blank", rel: "noopener" }, text);
const bluefy = kind => outside("https://apps.apple.com/app/id1492822055", kind ? "Get Bluefy" : "Bluefy", kind);
const page = () => location.origin + location.pathname;
const openInSafari = () => h("a", { class: "button", href: `x-safari-${page()}` }, "Open in Safari");
const copyAddress = () => { const b = h("button", { type: "button", onclick: () => busy(b, null, async () => { await navigator.clipboard.writeText(page()); toast("Copied. Paste it in the address bar."); }) }, "Copy the address"); return b; };

/** How to get Bluetooth on this iPhone or iPad, from where someone is now. */
function iphoneHelp() {
  const other = h("p", { class: "soft" }, "Or use the free browser ", bluefy(), ", which needs no extension. Open this page there and log in.");
  if (fromHomeScreen()) return [h("p", {}, "You opened LoopBand from your Home Screen. Extensions such as beacio don't work there. Open it in Safari itself."), h("div", { class: "row" }, openInSafari(), copyAddress()), other];
  if (!inSafari()) return [h("p", {}, "On an iPhone or iPad, Chrome and other browsers can't use Bluetooth. Safari can, with the free extension ", outside("https://apps.apple.com/app/id6761301368", "beacio"), "."), h("div", { class: "row" }, openInSafari(), copyAddress()), other];
  return [h("p", {}, "Safari needs the free extension ", outside("https://apps.apple.com/app/id6761301368", "beacio"), ", and your permission to use it on this page:"),
    h("ol", { class: "steps" }, h("li", {}, "Tap the menu button next to the address bar, then Manage Extensions. Turn beacio on."),
      h("li", {}, "Open the same menu, tap beacio and choose Always Allow."), h("li", {}, "If it offers Enable Web Bluetooth, tap that too."), h("li", {}, "Reload this page.")),
    h("p", { class: "soft" }, "Use a normal tab, because extensions are usually off in a private one."),
    h("div", { class: "row" }, h("button", { type: "button", onclick: () => location.reload() }, "Reload page")), other];
}

/** On an iPhone, say from the start what the treadmill needs. */
function iphoneTip() {
  if (!onIphone() || hasBluetooth() || localStorage.getItem("nobluetoothtip")) return null;
  const card = h("section", { class: "card stack", hidden: true }, h("h2", {}, "Using your treadmill with this iPhone or iPad?"), iphoneHelp(),
    h("div", {}, h("button", { type: "button", class: "quiet", onclick: () => { localStorage.setItem("nobluetoothtip", "1"); card.remove(); } }, "Don't show again")));
  const stop = whenBluetooth(() => card.remove()), late = setTimeout(() => { card.hidden = false; }, 1500);
  cleanup.push(() => { stop(); clearTimeout(late); });
  return card;
}

function bluetoothDialog(bySpeed) {
  const d = openDialog(h("h2", {}, "No Bluetooth here yet"),
    onIphone() ? h("div", { class: "stack" }, iphoneHelp()) : h("p", {}, "Open LoopBand in Chrome or Edge to read the distance from the treadmill."),
    h("p", {}, "You can also set the speed yourself, and keep it the same as the treadmill's."),
    h("div", { class: "row" }, h("button", { type: "button", class: "main", onclick: () => { d.close(); bySpeed(); } }, "Set the speed myself"),
      h("button", { type: "button", class: "quiet", onclick: () => d.close() }, "Cancel")));
  d.addEventListener("close", whenBluetooth(() => { d.close(); toast("Bluetooth is ready now. Connect your treadmill."); }));
}

// Keep the screen on while you walk: a locked phone loses its connection to the treadmill.
let lock = null, wantAwake = false;
async function awake(on) {
  wantAwake = on;
  if (!on) { lock?.release(); lock = null; return; }
  if (lock && !lock.released) return;
  try { lock = await navigator.wakeLock.request("screen"); if (!wantAwake) awake(false); } catch { /* not every browser can */ }
}
document.addEventListener("visibilitychange", () => { if (wantAwake && document.visibilityState === "visible") awake(true); });

// ---------- screens ----------

const MODES = {
  login: { title: "Log in", password: "Password" },
  join: { title: "Create account", password: "Password" },
  recover: { title: "Choose a new password", password: "New password", action: "Save and log in" },
};

function loginScreen() {
  let mode = "login";
  const error = errorLine();
  const name = h("input", { name: "name", autocomplete: "given-name", autocapitalize: "words", maxlength: "40" });
  const email = h("input", { name: "email", type: "email", required: true, autocomplete: "username" });
  const code = h("input", { name: "code", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: "40", placeholder: "ABCD-1234-EF56-7890" });
  const password = h("input", { name: "password", type: "password", required: true });
  const nameLabel = h("label", {}, "Your first name", name), codeLabel = h("label", {}, "Recovery code", code), passwordName = h("span");
  const hint = h("p", { class: "soft" }, "At least 8 characters. Pick one you don't use elsewhere.");
  const help = h("p", { class: "soft" }, "You got this code when you made your account, or later under Account. Without it, only the person who set up this LoopBand can give you a new password.");
  const submit = h("button", { class: "main" }), title = h("h1");
  const other = (next, text) => h("button", { type: "button", class: "quiet", "data-hide": next, onclick: () => show(next) }, text);
  const swaps = [other("recover", "Forgot your password?"), other("join", "New here? Create an account"), other("login", "Back to log in")];
  const show = next => {
    mode = next;
    const { title: heading, action = heading, password: label } = MODES[mode], fresh = mode !== "login";
    title.textContent = heading;
    submit.textContent = action;
    passwordName.textContent = label;
    password.autocomplete = fresh ? "new-password" : "current-password";
    if (fresh) password.minLength = 8; else password.removeAttribute("minlength");
    nameLabel.hidden = !(name.required = mode === "join");
    codeLabel.hidden = help.hidden = !(code.required = mode === "recover");
    hint.hidden = !fresh;
    swaps.forEach(b => { b.hidden = b.dataset.hide === mode || (mode === "join" && b.dataset.hide === "recover"); });
    error.textContent = "";
  };
  const form = h("form", { class: "stack", onsubmit: e => {
    e.preventDefault();
    busy(submit, error, async () => {
      user = mode === "join" ? await api.signUp(name.value, email.value, password.value)
        : mode === "recover" ? await api.recover(email.value, code.value, password.value) : await api.logIn(email.value, password.value);
      if (mode !== "login") await recoveryDialog(mode === "join" ? "Welcome to LoopBand" : "Your password is changed").catch(e => toast(e.message));  // the dashboard offers it again
      go();
    });
  } }, title, nameLabel, h("label", {}, "E-mail address", email), codeLabel, h("label", {}, passwordName, password), hint, help, error, submit, h("div", { class: "stack tight" }, swaps));
  show("login");
  main.replaceChildren(h("div", { class: "page login stack" },
    h("div", { class: "sign" }, h("div", {}, h("strong", {}, "LoopBand"), h("small", {}, "Walk somewhere on your treadmill"))), form));
}

/** Makes a recovery code and shows it, this once. */
async function recoveryDialog(title, done = () => {}) {
  const code = await api.newRecoveryCode();
  const copy = h("button", { type: "button", onclick: () => busy(copy, null, async () => { await navigator.clipboard.writeText(code); toast("Copied."); }) }, "Copy code");
  const d = openDialog(h("h2", {}, title), h("p", {}, "This is your recovery code. If you forget your password, you need it to choose a new one."),
    h("p", { class: "num code" }, code), h("p", {}, "Save it somewhere safe, for example in your notes. LoopBand can't show it again, but you can make a new one under Account."),
    h("div", { class: "row" }, h("button", { type: "button", class: "main", onclick: () => d.close() }, "I saved it"), copy));
  d.addEventListener("close", done);
}

const isLoop = r => r.start_name === r.end_name;
const journey = r => isLoop(r) ? `Loop from ${r.start_name}` : `${r.start_name} to ${r.end_name}`;

/** The name on the signpost, with where it starts and ends underneath. */
function signText(r, tag = "div") {
  return h(tag, {}, h("strong", {}, r.title || r.end_name),
    h("small", {}, r.title ? journey(r) : isLoop(r) ? "a loop" : `from ${r.start_name}`));
}

function routeSign(r) {
  const left = r.total_km - r.at_km;
  return h("li", {},
    h("a", { class: `sign${r.completed_at ? " done" : ""}`, href: `#/route/${r.id}` }, r.photo ? photoOf(r.photo) : null, signText(r),
      h("div", { class: "km num" }, km(r.completed_at ? r.total_km : left),
        h("small", {}, r.completed_at ? `arrived ${new Date(r.completed_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : r.at_km ? "to go" : "not started"))),
    r.completed_at ? null : track(r.at_km / r.total_km));
}

// ---------- dashboard ----------

const stat = (name, value, note) => h("div", {}, h("dt", {}, name), h("dd", { class: "num" }, value, note ? h("small", {}, note) : null));
const badge = a => h("li", { class: a.earned_at ? "" : "locked" }, h("span", { class: "medal", "aria-hidden": "true" }, a.icon),
  h("div", {}, h("h3", {}, a.title), h("p", {}, a.how),
    a.earned_at ? h("p", { class: "soft" }, `Earned ${day(a.earned_at)}`)
      : a.target > 1 ? h("div", {}, h("p", { class: "soft num" }, `${a.value.toLocaleString("en-GB")} of ${a.target.toLocaleString("en-GB")}`), track(a.value / a.target)) : null));

/** Bars for kilometres per day or week. Point at or tap a bar to read it. */
function walkChart(data) {
  const chart = h("div", { class: "bars" }), readout = h("p", { class: "soft num", role: "status" });
  const short = d => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  function draw(kind) {
    const items = data[kind], top = Math.max(1, ...items.map(i => i.km));
    const step = [0.5, 1, 2, 5, 10, 20, 50, 100, 200].find(s => top / s <= 4) ?? 500;
    const max = Math.ceil(top / step) * step;
    const total = `${km(items.reduce((sum, i) => sum + i.km, 0))} in the last ${kind === "days" ? "14 days" : "12 weeks"}`;
    readout.textContent = total;
    const name = d => kind === "days" ? d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : `Week of ${short(d)}`;
    const lines = [];
    for (let v = 0; v <= max + 1e-9; v += step) {
      const line = h("div", { class: "line" }, h("span", { class: "num" }, v.toLocaleString("en-GB")));
      line.style.bottom = `${v / max * 100}%`;
      lines.push(line);
    }
    const columns = items.map((item, i) => {
      const d = new Date(`${item.date}T12:00`), bar = h("i");
      bar.style.height = `${item.km / max * 100}%`;
      const label = (items.length - 1 - i) % 3 === 0 ? h("span", {}, short(d)) : null;
      const read = () => { readout.textContent = `${name(d)}: ${km(item.km)}`; };
      return h("div", { class: "column", onpointerenter: read, onclick: read, onpointerleave: () => { readout.textContent = total; } }, bar, label);
    });
    chart.replaceChildren(...lines, h("div", { class: "columns" }, columns));
    chart.setAttribute("role", "img");
    chart.setAttribute("aria-label", `${total}. ${items.filter(i => i.km).map(i => `${name(new Date(`${i.date}T12:00`))}: ${km(i.km)}`).join(", ")}`);
    for (const b of tabs.children) b.setAttribute("aria-pressed", String(b.dataset.kind === kind));
  }
  const tabs = h("div", { class: "tabs" }, [["days", "Days"], ["weeks", "Weeks"]].map(([kind, text]) =>
    h("button", { type: "button", "data-kind": kind, onclick: () => draw(kind) }, text)));
  draw("days");
  return h("section", { class: "card stack" }, h("div", { class: "row spread" }, h("h2", {}, "Kilometres walked"), tabs), readout, chart);
}

/** The weekly goal, and what it takes to reach it by Sunday. */
function goal(d) {
  const change = () => {
    const input = h("input", { inputmode: "decimal", required: true, value: d.goal_km ? String(d.goal_km) : "", autocomplete: "off" }), error = errorLine();
    const save = h("button", { class: "main" }, "Save goal");
    const set = value => busy(save, error, async () => {
      if (Number.isNaN(value)) throw new Error("Use only numbers, for example 15.");
      await api.setGoal(value);
      box.close();
      go();
    });
    const box = openDialog(h("h2", {}, "Your weekly goal"), h("p", { class: "soft" }, "A week runs from Monday to Sunday."),
      h("form", { class: "stack", onsubmit: e => { e.preventDefault(); set(Number(input.value.trim().replace(",", "."))); } },
        h("label", {}, "Kilometres per week", input), error,
        h("div", { class: "row" }, save, d.goal_km ? h("button", { type: "button", class: "quiet danger", onclick: () => set(null) }, "Remove goal") : null,
          h("button", { type: "button", class: "quiet", onclick: () => box.close() }, "Cancel"))));
  };
  if (!d.goal_km) return h("button", { type: "button", class: "small", onclick: change }, "Set a weekly goal");
  const left = d.goal_km - d.week_km, onTrack = d.week_km >= d.goal_km * (7 - d.days_left) / 7;
  const text = left <= 0.005 ? "Goal reached. Well done!"
    : d.days_left === 1 ? `${km(left)} left, and today is the last day.`
    : `${onTrack ? "You're on track" : "You're a bit behind"}: ${km(left / d.days_left)} a day gets you there by Sunday.`;
  return h("div", { class: "goal" }, track(d.week_km / d.goal_km),
    h("p", {}, h("b", { class: "num" }, `Goal: ${d.goal_km.toLocaleString("en-GB")} km. `), text),
    h("button", { type: "button", class: "small", onclick: change }, "Change goal"));
}

/** Who leads this week, and the races at home. */
function challenges(d) {
  if (d.people.length < 2) {
    return h("section", { class: "card stack tight" }, h("h2", {}, "Challenges"), h("p", {}, "Walk against someone in your home: who walks the most this week, or who gets somewhere first. ", h("a", { href: "#/account" }, "Invite someone"), " with your home's code."));
  }
  const { weeks, races } = d.challenges, names = list => list.map(p => p.me ? "you" : p.name).join(" and ");
  const [first, second] = d.people, lead = first.week_km - second.week_km, left = d.days_left === 1 ? "Today is the last day." : `${d.days_left} days left.`;
  const standing = !first.week_km ? "Nobody walked yet this week." : lead < 0.005 ? `It's a tie at the top. ${left}`
    : `${first.me ? "You lead" : `${first.name} leads`} this week by ${km(lead)}. ${left}`;
  const trophies = p => weeks.filter(w => w.me === p.me && w.name === p.name).length;
  const over = r => r.people[0]?.finished_at, goalOf = r => r.place ? `First to ${r.place}` : `First to walk ${km(r.target_km)}`;
  const race = r => {
    const stop = h("button", { type: "button", class: "quiet danger small", onclick: () => confirmDialog("Stop this race?", "It disappears for everyone in your home. Nobody loses any kilometres.", "Stop race", async () => { await api.cancelRace(r.id); go(); }) }, "Stop race");
    const winner = r.people.filter(p => p.finished_at && p.finished_at === over(r));
    return h("div", { class: "race" }, h("div", { class: "row spread" }, h("h3", {}, goalOf(r)), over(r) ? null : stop),
      over(r) ? h("p", {}, `🥇 ${winner.some(p => p.me) ? "You" : winner[0].name} won on ${day(over(r))}.`)
        : h("ul", { class: "stack tight" }, r.people.map(p => h("li", {}, p.me ? h("b", {}, p.name) : h("span", {}, p.name), h("span", { class: "num" }, `${km(Math.min(p.km, r.target_km))} of ${km(r.target_km)}`), track(p.km / r.target_km)))));
  };
  const begin = () => {
    const input = h("input", { inputmode: "decimal", required: true, value: "10", autocomplete: "off" }), error = errorLine(), save = h("button", { class: "main" }, "Start race");
    const box = openDialog(h("h2", {}, "Start a race"), h("p", {}, "Everyone in your home takes part. Kilometres count from now, on any route."),
      h("form", { class: "stack", onsubmit: e => { e.preventDefault(); busy(save, error, async () => { await api.startRace(Number(input.value.trim().replace(",", "."))); box.close(); go(); }); } },
        h("label", {}, "First to walk (km)", input), error, h("div", { class: "row" }, save, h("button", { type: "button", class: "quiet", onclick: () => box.close() }, "Cancel"))),
      h("p", { class: "soft" }, "To race to the next town, walk a route together and start the race on that route's page."));
  };
  return h("section", { class: "card stack" }, h("div", { class: "row spread" }, h("h2", {}, "Challenges at home"), h("button", { type: "button", class: "small", onclick: begin }, "Start a race")),
    h("p", {}, h("b", {}, standing), d.last_week.length ? ` Last week's winner: ${names(d.last_week)}, with ${km(d.last_week[0].km)}. 🏆` : ""),
    h("table", {}, h("thead", {}, h("tr", {}, ["Name", "This week", "In total", "Weeks won"].map(t => h("th", { scope: "col" }, t)))),
      h("tbody", {}, d.people.map(p => h("tr", { class: p.me ? "me" : "" }, h("th", { scope: "row" }, h("span", { class: "who" }, face(p.name, p.look), p.name)),
        h("td", { class: "num" }, km(p.week_km)), h("td", { class: "num" }, km(p.total_km)), h("td", { class: "num" }, String(trophies(p))))))),
    races.filter(r => !over(r)).map(race), races.filter(over).slice(0, 2).map(race));
}

async function dashboardScreen(current) {
  const d = await api.dashboard();
  if (!current()) return;
  const safe = h("button", { type: "button", onclick: () => busy(safe, null, () => recoveryDialog("Your recovery code", go)) }, "Show my code");
  const more = d.week_km - d.last_week_km;
  const compare = !d.last_week_km ? "" : Math.abs(more) < 0.05 ? "The same as all of last week." : more > 0 ? `${km(more)} more than all of last week.` : `${km(-more)} to go to match last week.`;
  main.replaceChildren(h("div", { class: "page wide stack" },
    h("h1", { class: "hidden" }, "Dashboard"),
    iphoneTip(),
    d.safe ? null : h("section", { class: "card row spread" }, h("div", {}, h("h2", {}, "Get a recovery code"), h("p", {}, "With this code you can choose a new password if you ever forget yours.")), safe),
    h("section", { class: "card hero" },
      h("div", { class: "me-now" }, h("a", { href: "#/collection/outfits", "aria-label": "Change your outfit" }, walkerPicture(api.look())), h("div", {}, h("p", {}, `${user.name}, this week you walked`), h("p", { class: "big num" }, fmt(d.week_km, d.week_km < 100 ? 1 : 0), h("small", {}, " km")), compare && !d.goal_km ? h("p", { class: "soft" }, compare) : null), h("div", { class: "full" }, goal(d))),
      h("dl", { class: "totals" }, stat("This month", km(d.month_km)), stat("In total", km(d.total_km)),
        stat("Time walked", duration(d.minutes)), stat("Streak", `${d.streak} ${d.streak === 1 ? "day" : "days"}`, d.best_streak > d.streak ? `best ${d.best_streak}` : null))),
    d.route ? h("section", { class: "stack tight" }, h("h2", {}, "Keep walking"), h("ul", {}, routeSign(d.route)))
      : h("section", { class: "empty" }, h("h2", {}, "Where do you want to walk to?"), h("p", {}, "Pick a ready-made route, or plan your own."), h("a", { class: "button main", href: "#/routes" }, "Choose a route")),
    d.review ? h("section", { class: "card row spread" }, h("div", {}, h("h2", {}, `Your ${d.review} in a picture`), h("p", {}, "Your kilometres, your favourite places and a map of everywhere you walked.")), h("a", { class: "button", href: `#/year/${d.review}` }, "See your year")) : null,
    challenges(d),
    h("div", { class: "side" }, walkChart(d),
      h("section", { class: "card stack" }, h("div", { class: "row spread" }, h("h2", {}, "Achievements"), h("a", { href: "#/collection/achievements" }, `${d.earned_count} of ${d.achievement_count}`)),
        d.earned.length ? h("ul", { class: "recent" }, d.earned.map(a => h("li", {}, h("span", { class: "medal", "aria-hidden": "true" }, a.icon), h("div", {}, h("b", {}, a.title), h("p", { class: "soft" }, a.how)))))
          : h("p", { class: "soft" }, "Your first walk earns the first one.")))));
}

// ---------- routes ----------

// How you look at the ready-made routes. Kept while the page is open, so it is the same when you come back from a route.
const routeList = { which: "all", order: "short", view: "photo" };

function photoOf(p) {
  const img = h("img", { src: smaller(p.photo), alt: "", loading: "lazy", onerror: () => { img.src !== p.photo ? img.src = p.photo : img.remove(); } });  // not every photo has every size
  img.style.objectPosition = p.at ?? "50% 50%";
  return img;
}
/** The photo of a ready-made route, with its maker, as the licences ask. */
const routePhoto = r => h("div", { class: "view-of" }, photoOf(r.photo), h("a", { href: r.photo.photo_page, target: "_blank", rel: "noopener" }, `Photo: ${r.photo.maker}, ${r.photo.licence}`));
function routeMap(title, shape) {
  const map = sharedMap(title);
  map.whenSeen(shape);
  return h("div", { class: "view-of" }, map.canvas);
}

/** Five stars to press. Pressing the number you gave takes them away. */
function starRow(title, key) {
  const row = h("div", { class: "stars", role: "group", "aria-label": `Your stars for ${title}` });
  const draw = () => {
    const given = api.starsOf(key);
    [...row.children].forEach((b, i) => { b.classList.toggle("on", i < given); b.setAttribute("aria-pressed", String(i + 1 === given)); });
  };
  row.append(...[1, 2, 3, 4, 5].map(n => h("button", { type: "button", "aria-label": `${n} ${n === 1 ? "star" : "stars"}`, onclick: () => busy({}, null, async () => { await api.giveStars(key, api.starsOf(key) === n ? 0 : n); draw(); }) }, "★")));
  draw();
  return row;
}

async function routesScreen(current) {
  const [routes, ready, groups] = await Promise.all([api.listRoutes(), api.listReady(), api.groups()]);
  if (!current()) return;
  const active = routes.filter(r => !r.completed_at), done = routes.filter(r => r.completed_at);
  const card = r => {
    const mine = active.find(a => a.ready_key === r.key), finished = done.some(a => a.ready_key === r.key);
    const add = h("button", { type: "button", onclick: () => busy(add, null, async () => {
      const id = await api.addReady(r.key);
      location.hash = `#/route/${id}`;
    }) }, finished ? "Walk it again" : "Walk this route");
    const stops = r.stops.slice(1, -1).map(s => s[0]), lands = [...new Set(r.countries.map(c => c[0]))];
    return h("li", { class: "ready" }, routeList.view === "map" ? routeMap(r.title, r.shape) : routePhoto(r),
      h("div", { class: "stack tight" }, h("div", { class: "row spread" }, h("b", { class: "num length" }, km(r.total_km)), starRow(r.title, r.key)), h("h3", {}, r.title), h("p", {}, r.about),
        h("p", { class: "flags", role: "img", "aria-label": lands.map(c => countryName(c, true)).join(", ") }, lands.map(flag).join(" ")),
        h("p", { class: "soft" }, stops.length ? `Past ${stops.slice(0, 3).join(", ")}${stops.length > 3 ? ` and ${stops.length - 3} more` : ""}` : `From ${r.stops[0][0]} to ${r.stops.at(-1)[0]}`),
        h("div", { class: "go" }, mine ? h("a", { class: "button", href: `#/route/${mine.id}` }, "Continue") : add)));
  };
  const groupCard = g => {
    const join = h("button", { type: "button", class: "main", onclick: () => busy(join, null, async () => {
      const id = await api.joinGroup(g.party);
      location.hash = `#/route/${id}`;
    }) }, "Walk along");
    return h("li", { class: "ready" }, routeMap(g.title || journey(g), g.shape), h("div", { class: "stack tight" },
      h("h3", {}, g.title || journey(g)),
      h("p", {}, `${g.walkers.map(w => `${w.name} is at ${km(w.at_km)}`).join(", ")} of ${km(g.total_km)}. You start at the beginning and walk at your own pace.`),
      h("div", {}, join)));
  };
  const list = h("ul", { class: "gallery" }), count = h("p", { class: "soft", role: "status" });
  const orders = { short: (a, b) => a.total_km - b.total_km, long: (a, b) => b.total_km - a.total_km, name: (a, b) => a.title.localeCompare(b.title),
    stars: (a, b) => api.starsOf(b.key) - api.starsOf(a.key) || a.total_km - b.total_km };
  const show = () => {
    const { which, order } = routeList, found = ready.filter(r => which === "all" || r.kind === which || r.countries.some(([c]) => continentOf(c) === which)).sort(orders[order]);
    count.textContent = `${found.length} ${found.length === 1 ? "route" : "routes"}`;
    list.replaceChildren(...found.map(card));
  };
  const change = name => value => { routeList[name] = value; show(); };
  const order = h("select", { onchange: () => change("order")(order.value) }, [["short", "Shortest first"], ["long", "Longest first"], ["stars", "Most stars first"], ["name", "Name, A to Z"]].map(([value, text]) => h("option", { value }, text)));
  order.value = routeList.order;
  show();
  main.replaceChildren(h("div", { class: "page wide stack" },
    h("div", { class: "row spread" }, h("h1", {}, "Your routes"), h("a", { class: "button main", href: "#/new" }, "Plan your own")),
    active.length ? h("ul", { class: "stack" }, active.map(routeSign))
      : h("p", { class: "empty" }, "No route yet. Plan your own, or pick one below. Every kilometre on the treadmill moves you along it, and your place is saved."),
    groups.length ? h("h2", { class: "gap" }, "Walk along with someone") : null,
    groups.length ? h("ul", { class: "gallery" }, groups.map(groupCard)) : null,
    h("h2", { class: "gap" }, "Ready-made routes"),
    choices([["all", "All"], ["sights", "Past the sights"], ["journey", "Long journeys"], ...continents.map(c => [c, c])], routeList.which, change("which")),
    h("div", { class: "row spread sorting" }, h("label", {}, "Sort by", order), choices([["photo", "Photos"], ["map", "Maps"]], routeList.view, change("view"))), count, list,
    done.length ? h("h2", { class: "gap" }, "Completed") : null,
    done.length ? h("ul", { class: "stack" }, done.map(routeSign)) : null));
}

async function newScreen(current) {
  const picked = { start: null, end: null };
  let plan = 0, clearMap = () => {};
  const mapEl = h("div", { class: "map" });
  const result = h("div", { class: "stack" });
  const weather = h("input", { type: "checkbox", checked: true });

  function placePicker(side, label) {
    const box = h("div");
    const search = (text = "") => {
      const error = errorLine(), list = h("ul", { class: "results", hidden: true });
      const input = h("input", { value: text, required: true, maxlength: "200", placeholder: "City, street or landmark", autocomplete: "off" });
      const find = h("button", {}, "Find");
      box.replaceChildren(h("form", { onsubmit: e => {
        e.preventDefault();
        busy(find, error, async () => {
          list.hidden = true;
          const places = await api.findPlaces(input.value);
          if (!places.length) throw new Error("No place found. Check the spelling, or add the country.");
          list.replaceChildren(...places.map(p => h("li", {}, h("button", { type: "button", onclick: () => {
            picked[side] = p;
            box.replaceChildren(h("p", {}, h("b", {}, label)),
              h("div", { class: "picked" }, h("span", {}, p.name),
                h("button", { type: "button", class: "quiet", onclick: () => { picked[side] = null; search(p.name); preview(); } }, "Change")));
            preview();
          } }, h("b", {}, p.name), h("br"), h("span", { class: "soft" }, p.detail)))));
          list.hidden = false;
        });
      } }, h("div", { class: "find" }, h("label", {}, label, input), find), error, list));
    };
    search();
    return box;
  }

  async function preview() {
    const mine = ++plan;
    clearMap();
    clearMap = () => {};
    result.replaceChildren();
    if (!picked.start || !picked.end) return;
    result.replaceChildren(h("p", { class: "soft", role: "status" }, "Planning the walking route. Long routes can take a minute."));
    try {
      const route = await api.planRoute(picked);
      if (mine !== plan || !current()) return;
      const before = new Set();
      map.eachLayer(l => before.add(l));
      drawRoute(map, route.points);
      clearMap = () => map.eachLayer(l => { if (!before.has(l)) l.remove(); });
      const error = errorLine(), title = h("input", { maxlength: "60", placeholder: picked.end.name, autocomplete: "off" });
      const save = h("button", { type: "button", class: "main", onclick: () => busy(save, error, async () => {
        const id = await api.addPlanned({ ...picked, title: title.value.trim(), use_weather: weather.checked });
        location.hash = `#/route/${id}`;
      }) }, "Save route");
      result.replaceChildren(
        h("div", { class: "sign" }, h("div", {}, h("strong", {}, picked.end.name), h("small", {}, `from ${picked.start.name}`)),
          h("div", { class: "km num" }, km(route.total_km), h("small", {}, `${duration(route.total_km / 4.5 * 60)} at 4.5 km/h`))),
        h("label", {}, "Name (optional)", title),
        h("label", { class: "check" }, weather, h("span", {}, "Let the weather on the route change my progress")),
        error, save);
      result.scrollIntoView({ block: "nearest" });
    } catch (e) {
      if (mine !== plan || !current()) return;
      const again = h("button", { type: "button", onclick: preview }, "Try again");
      result.replaceChildren(h("p", { class: "error", role: "alert" }, e.message), h("div", {}, again));
    }
  }

  main.replaceChildren(h("div", { class: "split" }, mapEl,
    h("div", { class: "panel stack" }, h("h1", {}, "Plan a route"), placePicker("start", "From"), placePicker("end", "To"), result)));
  const map = makeMap(mapEl);
  cleanup.push(() => map.remove());
}

function windBox(c, usesWeather, clock) {
  const w = c.weather;
  if (!w) return h("p", { class: "soft" }, "The weather service isn't answering, so walks count as they are for now.");
  const against = Math.round(c.headwind), effect = Math.round((c.factor - 1) * 100);
  const kind = w.wind_kmh < 3 ? "Hardly any wind"
    : against > 2 ? `${against} km/h headwind` : against < -2 ? `${-against} km/h tailwind` : `${Math.round(w.wind_kmh)} km/h side wind`;
  const sky = [71, 73, 75, 77, 85, 86].includes(w.code) ? "snow" : w.code >= 95 ? "thunderstorm" : w.code >= 80 || w.code >= 61 ? "rain"
    : w.code >= 51 ? "drizzle" : w.code >= 45 ? "fog" : w.code === 3 ? "overcast" : w.code >= 1 ? "partly cloudy" : "clear sky";
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 48 48");
  svg.setAttribute("aria-hidden", "true");
  const add = (tag, attrs) => { const e = document.createElementNS(ns, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); svg.append(e); };
  add("circle", { cx: 24, cy: 24, r: 22, fill: "none", stroke: "#c9d3de", "stroke-width": 2 });
  add("circle", { cx: 24, cy: 24, r: 4, fill: "#c8202f" });
  // Up is the way you walk. The arrow shows where the wind blows.
  add("path", { d: "M24 4v11M19 10l5 6 5-6", fill: "none", stroke: "#123a7c", "stroke-width": 4, transform: `rotate(${w.wind_from - c.heading} 24 24)` });
  return h("div", { class: "wind" }, svg, h("div", {},
    h("p", {}, h("b", {}, kind), `, ${Math.round(w.temp)} °C, ${sky}`),
    h("p", { class: "soft" }, !usesWeather ? "Weather doesn't change your progress on this route."
      : effect ? `Right now 1 km on the treadmill moves you ${fmt(c.factor, 2)} km.` : "No effect on your progress right now."), clock));
}

function walkRow(w, extra) {
  const gain = w.to_km - w.from_km;
  const wind = w.weather && w.headwind !== null
    ? Math.abs(w.headwind) < 2 ? "no head or tailwind" : `${Math.round(Math.abs(w.headwind))} km/h ${w.headwind > 0 ? "headwind" : "tailwind"}` : null;
  return h("li", {},
    h("div", {}, extra ? h("p", {}, extra) : null,
      h("p", { class: extra ? "soft" : "" }, day(w.at)),
      h("p", { class: "soft" }, [w.minutes ? duration(w.minutes) : null, wind].filter(Boolean).join(", "))),
    h("div", { class: "amount num" }, h("b", {}, km(w.belt_km)),
      h("p", { class: "soft" }, `${km(gain)} on route`),
      gain >= 0.005 ? h("button", { type: "button", class: "quiet small", "aria-label": `Share your walk of ${day(w.at)}`, onclick: e => busy(e.currentTarget, null, () => shareDialog(w.id)) }, "Share") : null));
}

/** Check the distance against the treadmill, then save the walk. */
function saveWalkDialog(route, source, start, done) {
  const id = start.id ?? newId(), error = errorLine();
  const distance = h("input", { inputmode: "decimal", required: true, value: start.km ? start.km.toFixed(2) : "", autocomplete: "off" });
  const minutes = h("input", { inputmode: "decimal", value: start.ms ? String(Math.max(1, Math.round(start.ms / 60000))) : "", autocomplete: "off" });
  const save = h("button", { class: "main" }, "Save walk");
  const measured = source === "treadmill";
  const read = input => input.value.trim() === "" ? null : Number(input.value.replace(",", "."));
  const d = openDialog(h("h2", {}, source === "typed" ? "Add a walk" : "Finish this walk"),
    h("p", { class: "soft" }, measured ? "This is what the treadmill reported. Change it if the display says something else." : "Use the numbers on the treadmill's display."),
    h("form", { class: "stack", onsubmit: e => {
      e.preventDefault();
      busy(save, error, async () => {
        const [walked, time] = [read(distance), read(minutes)];
        if (Number.isNaN(walked) || Number.isNaN(time)) throw new Error("Use only numbers, for example 3.5.");
        const r = await api.saveWalk(route.id, { client_id: id, km: walked, minutes: time, source });
        d.close();
        done(r);
      });
    } },
    h("div", { class: "row even" }, h("label", {}, "Distance (km)", distance), h("label", {}, "Time (minutes)", minutes)),
    error, h("div", { class: "row" }, save, h("button", { type: "button", class: "quiet", onclick: () => d.close() }, "Cancel"))));
}

const GOLD = new Set(SETS.wonders);
/** Wikipedia keeps its photos in a few sizes. */
const smaller = url => url?.replace("/960px-", "/500px-");

/** The picture side of a postcard, in the colours of its country. */
function cardFront(c, large = false) {
  const [one, two] = colours(c.country), land = c.country ? countryName(c.country, true) : "LoopBand", gold = GOLD.has(c.article);
  const photo = c.photo ? h("img", { src: large ? c.photo : smaller(c.photo), alt: "", loading: "lazy", onerror: () => { photo.src !== c.photo ? photo.src = c.photo : photo.remove(); } }) : null;  // not every photo has every size
  const card = h("div", { class: `front${gold ? " gold" : ""}` }, photo,
    h("span", { class: "stamp", "aria-hidden": "true" }, h("i", {}, c.country ? flag(c.country) : "🥾"), h("small", {}, land)),
    gold ? h("span", { class: "wonder" }, "✨ World wonder") : null,
    h("span", { class: "greeting" }, h("small", {}, "Greetings from"), h("b", { class: c.name.length > 22 ? "long" : c.name.length > 13 ? "middle" : "" }, c.name)));
  card.style.setProperty("--one", one);
  card.style.setProperty("--two", two);
  return card;
}

const postcard = c => h("button", { type: "button", class: "postcard", "aria-label": `Postcard from ${c.name}`, onclick: () => cardDialog(c) }, cardFront(c));

/** Both sides of a postcard. The makers of the photo and the text are named, as their licences ask. */
function cardDialog(c) {
  const [one, two] = colours(c.country), when = new Date(c.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const back = h("div", { class: "back" }, h("div", { class: "stack tight" }, h("h2", {}, c.name), h("p", {}, c.story)),
    h("div", { class: "address" }, h("span", { class: "postmark" }, when), h("p", {}, user.name), h("p", {}, c.place ?? "LoopBand"), h("p", {}, c.country ? countryName(c.country, true) : "On the road")));
  back.style.setProperty("--one", one);
  back.style.setProperty("--two", two);
  const d = openDialog(cardFront(c, true), back, c.photo ? creditLine(c) : h("p", { class: "credit" }, "Text: ", h("a", { href: c.link, target: "_blank", rel: "noopener" }, "Wikipedia, CC BY-SA 4.0")),
    h("button", { type: "button", class: "main", onclick: () => d.close() }, "Close"));
  d.classList.add("mail");
}

const creditLine = c => h("p", { class: "credit" }, "Photo: ", h("a", { href: c.photo_page, target: "_blank", rel: "noopener" }, `${c.maker}, ${c.licence}`),
  ". Text: ", h("a", { href: c.link, target: "_blank", rel: "noopener" }, "Wikipedia, CC BY-SA 4.0"));

function storyDialog(s) {
  const d = openDialog(h("img", { class: "wide-photo", src: s.photo, alt: `Photo of ${s.name}` }), h("h2", {}, s.name), h("p", {}, s.story), creditLine(s),
    h("button", { type: "button", class: "main", onclick: () => d.close() }, "Close"));
}

const storyList = list => h("ul", { class: "passed" }, list.map(s => h("li", {}, h("button", { type: "button", onclick: () => storyDialog(s) },
  h("img", { src: s.photo, alt: "", loading: "lazy" }), h("b", {}, s.name)))));

/** The stories between two points of a route. Some may still have to be looked up, so ask a few times. */
async function passedStories(route, from, to, show) {
  for (let i = 0; i < 12; i++) {
    const answer = await api.passed(route, from, to).catch(() => null);
    if (!answer) return;
    if (show(answer.stories) === false || !answer.pending) return;
    await new Promise(r => setTimeout(r, 8000));
  }
}

function resultDialog(route, r) {
  const gain = r.walk.to_km - r.walk.from_km;
  const passed = route.stops.filter(([, at]) => at > r.walk.from_km && at <= r.walk.to_km && at < route.total_km).map(([name]) => name);
  const seen = h("div", { class: "stack", hidden: true });
  passedStories(route, r.walk.from_km, r.walk.to_km, list => {
    const cards = r.postcards.map(c => c.article), others = list.filter(s => !cards.includes(s.article));
    seen.hidden = !others.length;
    seen.replaceChildren(h("h3", {}, "What you passed"), storyList(others));
    return d.open;
  });
  const d = openDialog(
    h("h2", {}, r.arrived ? `You've arrived in ${route.end_name}!` : `${km(gain)} closer to ${route.end_name}`),
    h("p", {}, r.arrived ? `You walked the whole ${km(route.total_km)} from ${route.start_name}.`
      : `You walked ${km(r.walk.belt_km)} on the treadmill. ${km(route.total_km - r.walk.to_km)} to go.`),
    r.postcards.length ? h("div", { class: "stack" }, h("h3", {}, r.postcards.length === 1 ? "You got a postcard" : `You got ${r.postcards.length} postcards`), h("div", { class: "album arriving" }, r.postcards.map(postcard))) : null,
    passed.length > r.postcards.length ? h("p", {}, `On the way you passed ${passed.join(", ")}.`) : null,
    seen,
    r.races.map(q => h("p", {}, h("b", {}, `🥇 You won the race${q.place ? ` to ${q.place}` : ` over ${km(q.target_km)}`}!`))),
    r.earned.length ? h("ul", { class: "badges" }, r.earned.map(a => h("li", {}, h("span", { class: "medal", "aria-hidden": "true" }, a.icon), h("div", {}, h("h3", {}, a.title), h("p", {}, a.how))))) : null,
    r.items.length ? h("div", { class: "stack" }, h("h3", {}, r.items.length === 1 ? "Something new to wear" : `${r.items.length} new things to wear`),
      h("ul", { class: "closet" }, r.items.map(i => h("li", {}, wearButton(i, () => d.querySelectorAll(".closet button").forEach(b => b.setAttribute("aria-pressed", String(api.look()[b.dataset.slot] === b.dataset.id)))))))) : null,
    h("div", { class: "row" }, h("button", { type: "button", class: "main", onclick: () => d.close() }, "Close"),
      gain >= 0.005 ? h("button", { type: "button", onclick: e => busy(e.currentTarget, null, async () => { await shareDialog(r.walk.id); d.close(); }) }, "Share this walk") : null));
}

const EVERYDAY = ["cafe", "bakery", "pub", "ice_cream", "artwork", "theatre", "farm", "station", "park", "water"];

/** A place on the map: what it is, where it is, and its photo and story when Wikipedia has them. */
function placeDialog(place, where) {
  const more = h("div", { class: "stack" });
  const d = openDialog(h("div", { class: "row" }, icon(place), h("div", {}, h("h2", {}, place.name || place.label), h("p", { class: "soft" }, place.name && place.name !== place.label ? `${place.label}, ${where.text}` : where.text))),
    more, h("button", { type: "button", class: "main", onclick: () => d.close() }, "Close"));
  if (!place.name || EVERYDAY.slice(0, 5).includes(place.kind)) return;
  more.append(h("p", { class: "soft" }, "Looking it up…"));
  api.article(place).then(c => more.replaceChildren(...!c ? [] : [
    c.photo && h("img", { class: "wide-photo", src: c.photo, alt: "" }), c.story && h("p", {}, c.story),
    h("p", { class: "credit" }, c.photo ? ["Photo: ", h("a", { href: c.photo_page, target: "_blank", rel: "noopener" }, c.maker), `, ${c.licence}. `] : null,
      h("a", { href: c.link, target: "_blank", rel: "noopener" }, "Read more on Wikipedia")),
  ].filter(Boolean))).catch(() => more.replaceChildren());
}

function streetDialog(found, removed) {
  const taken = found.taken ? new Date(found.taken).toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : "";
  const d = openDialog(h("img", { class: "wide-photo", src: found.url, alt: "The street near you" }),
    h("p", { class: "credit" }, `${taken ? `Taken in ${taken} by ` : "By "}${found.maker}, `,
      h("a", { href: `https://www.mapillary.com/app/?pKey=${encodeURIComponent(found.id)}`, target: "_blank", rel: "noopener" }, "Mapillary"), ", ",
      h("a", { href: "https://creativecommons.org/licenses/by-sa/4.0/", target: "_blank", rel: "noopener" }, "CC BY-SA 4.0")),
    h("div", { class: "row" }, h("button", { type: "button", class: "main", onclick: () => d.close() }, "Close"),
      h("button", { type: "button", class: "quiet", onclick: () => { d.close(); streetKeyDialog(removed); } }, "Change key")));
  d.classList.add("roomy");
}

function streetKeyDialog(done) {
  const input = h("input", { type: "password", autocomplete: "off", spellcheck: "false" }), error = errorLine();
  const save = h("button", { class: "main" }, "Save key");
  const put = key => async () => { await api.saveStreetKey(key); d.close(); done(); };
  const d = openDialog(h("h2", {}, "Street photos"),
    h("ol", { class: "steps" }, h("li", {}, "Open ", h("a", { href: "https://www.mapillary.com/dashboard/developers", target: "_blank", rel: "noopener" }, "Mapillary's developer page"), " and create a free account."),
      h("li", {}, "Register an application there. Reading photos is the only permission it needs."), h("li", {}, "Copy its client token and paste it here.")),
    h("form", { class: "stack", onsubmit: e => { e.preventDefault(); busy(save, error, put(input.value)); } },
      h("label", {}, "Client token", input), error,
      h("p", { class: "soft" }, "The key works for everyone in your home."),
      h("div", { class: "row" }, save, h("button", { type: "button", class: "quiet", onclick: () => d.close() }, "Cancel"),
        h("button", { type: "button", class: "quiet danger", onclick: e => busy(e.target, error, put(null)) }, "Remove key"))));
}

async function routeScreen(current, id) {
  const route = await api.getRoute(id).catch(e => {
    if (e.message === api.GONE && storedBelt()?.route === id) letGo();  // deleted on another device
    throw e;
  });
  const conditions = await api.conditions(route).catch(() => null);
  if (!current()) return;
  const mapEl = h("div", { class: "map" }, h("p", { class: "loading soft" }, "Loading the map…")), action = h("div", { class: "stack" });
  const nextEl = h("p"), toGo = h("span"), walkedLabel = h("span"), bar = h("i"), nearEl = h("p", { class: "soft" }), clockEl = h("p", { class: "soft" });
  let ticking;

  let following = false, myKm = route.at_km, map = null, weather = conditions?.weather ?? null;

  // The others on this route: a pin on the map and a line in the panel.
  let others = [];
  const mates = h("ul", { class: "mates" });
  const drawMates = list => {
    others = list;
    map?.mates(list);
    mates.replaceChildren(...(list.length ? list.map(m => {
      const gap = m.at_km - myKm;
      const place = m.arrived ? "has arrived" : Math.abs(gap) < 0.02 ? "is right next to you" : `is ${km(Math.abs(gap))} ${gap > 0 ? "ahead of" : "behind"} you`;
      return h("li", { class: "who" }, face(m.name, m.look), h("span", {}, h("b", {}, m.name), ` ${place}${m.walking ? ", walking now" : ""}`));
    }) : [h("li", { class: "soft" }, "Nobody else yet. The others in your home can join from their Routes page.")]));
  };
  const lookForMates = async () => {
    const companions = await api.companions(id);
    if (current()) drawMates(companions);
  };
  const racing = h("div", { class: "stack tight" });
  /** The race to the next stop that nobody has passed yet. */
  const drawRace = async () => {
    const [{ races }, companions] = await Promise.all([api.getChallenges(), api.companions(id)]);
    if (!current() || route.completed_at || !companions.length) return;
    const first = Math.max(route.at_km, ...companions.map(m => m.at_km));
    const [place, at] = route.stops.find(([, at]) => at > first + 0.05) ?? [route.end_name, route.total_km];
    if (first >= route.total_km - 0.05) return;
    const open = races.find(q => q.place && !q.people[0]?.finished_at && route.stops.concat([[route.end_name, route.total_km]]).some(([name, at]) => name === q.place && Math.abs(at - q.target_km) < 0.001));
    const begin = h("button", { type: "button", onclick: () => busy(begin, null, async () => { await api.raceTo(id, place, at); await drawRace(); }) }, `Race to ${place}`);
    racing.replaceChildren(open ? h("p", {}, h("b", {}, `🏁 Race to ${open.place}: `), "the first one there wins.") : h("div", {}, begin));
  };
  const together = on => async () => { await api.setTogether(route, on); go(); };
  const share = h("button", { type: "button", onclick: () => busy(share, null, together(true)) }, "Walk together");
  const groupBox = route.together ? h("section", { class: "stack tight" }, h("h2", {}, "Walking together"), mates, racing,
      h("div", {}, h("button", { type: "button", class: "quiet", onclick: () => confirmDialog("Stop walking together?", "You keep your route and your place on it. The others no longer see you, and you no longer see them.", "Stop walking together", together(false)) }, "Stop walking together")))
    : route.completed_at ? null : h("section", { class: "stack tight" }, h("h2", {}, "Walk together"),
      h("p", { class: "soft" }, "The others in your home can join this route. Everyone walks their own kilometres, and you see each other on the map."), h("div", {}, share));

  // ---------- the map ----------

  const view = h("button", { type: "button", class: "view", onclick: () => follow(!following) });
  const kind = h("button", { type: "button", class: "view kind", onclick: () => {
    const next = map?.kind === "3d" ? "flat" : "3d";
    localStorage.setItem("map", next);
    busy(kind, null, () => useMap(next));
  } });
  const label = () => {
    view.textContent = following ? "Show whole route" : "Zoom to me";
    kind.textContent = map?.kind === "3d" ? "Flat map" : "3D map";
    kind.hidden = !map || !can3d();
    scout.hidden = !following || touring;
  };
  /** Keep the map close on the walker, or show the whole route. */
  const follow = on => {
    following = on;
    split.classList.toggle("close", on);
    label();
    map?.follow(on);
    if (on) lookAround();
  };
  const here = () => pointAt(route.points, myKm)[0];
  const setLook = () => map?.look(scene(weather, here()));
  const on = { dragged: () => { following = false; label(); }, open: p => placeDialog(p, whereIs(p)), person: drawWalker(api.look()), failed: () => fallBack("The 3D map stopped, so this is the flat map."),
    slow: () => { if (localStorage.getItem("map") !== "3d") fallBack("The 3D map is slow on this device, so this is the flat map. You can switch back."); } };
  const fallBack = message => { if (current() && map?.kind === "3d") { toast(message); useMap("flat"); } };

  async function useMap(next) {
    let fresh = null;
    if (next === "3d") {
      try { fresh = await walkView(mapEl, route.points, on, scene(weather, here())); }
      catch (e) { console.warn("No 3D map:", e.message); if (current()) toast("The 3D map isn't available now, so this is the flat map."); }
      if (!current()) return fresh?.remove();
    }
    map?.remove();
    map = fresh ?? flatView(mapEl, route.points, on);
    mapEl.querySelector(".loading")?.remove();
    map.show(myKm);
    map.mates(others);
    map.places(places);
    map.follow(following);
    setLook();
    label();
  }

  // ---------- what is around you ----------

  let places = [], askedAt = null, askAgain, photoAt = null, photoBusy = false;
  const chip = h("button", { type: "button", class: "chip", hidden: true }), photo = h("button", { type: "button", class: "shot", hidden: true, "aria-label": "Street photo" });
  const scout = h("div", { class: "scout", hidden: true }, photo, chip);
  const aroundList = h("ul", { class: "around" }), aroundBox = h("section", { class: "stack tight", hidden: true }, h("h2", {}, "Around you"), aroundList);
  const streetBox = h("section", { class: "stack tight", hidden: true }, h("h2", {}, "Street photos"),
    h("p", { class: "soft" }, "See real photos of the street while you walk. It's free, but needs a key from Mapillary."),
    h("div", { class: "row" }, h("button", { type: "button", onclick: () => streetKeyDialog(() => { streetBox.hidden = true; photoAt = null; lookForPhoto(); }) }, "Add key"),
      h("button", { type: "button", class: "quiet", onclick: () => { localStorage.setItem("nostreet", "1"); streetBox.hidden = true; } }, "No thanks")));

  /** How far a place is, and on which side of you. */
  const whereIs = p => {
    const [x, y] = offset(here(), [p.lat, p.lon]), metres = Math.hypot(x, y);
    const turn = ((Math.atan2(x, y) * 180 / Math.PI - heading(route.points, myKm) + 540) % 360) - 180, side = turn < 0 ? "left" : "right", away = Math.abs(turn);
    const far = metres < 100 ? `${Math.max(10, Math.round(metres / 10) * 10)} m` : metres < 975 ? `${Math.round(metres / 50) * 50} m` : `${fmt(metres / 1000)} km`;
    return { metres, away, text: metres < 25 ? "right next to you" : `${far} ${away < 25 ? "straight ahead" : away < 70 ? `ahead on your ${side}` : away < 115 ? `to your ${side}` : "behind you"}` };
  };
  
  let around = "";
  const drawAround = () => {
    const near = places.map(p => ({ p, w: whereIs(p) })).filter(n => n.w.metres < 1000).sort((a, b) => a.w.metres - b.w.metres);
    const best = near.filter(n => n.w.away < 115 && n.w.metres < 700).sort((a, b) => a.w.metres + (EVERYDAY.includes(a.p.kind) ? 250 : 0) - b.w.metres - (EVERYDAY.includes(b.p.kind) ? 250 : 0))[0];
    const now = JSON.stringify([best?.p.id, best?.w.text, near.slice(0, 6).map(n => [n.p.id, n.w.text])]);
    if (now === around) return;  // leave the buttons alone while nothing changes
    around = now;
    chip.hidden = !best;
    if (best) {
      chip.replaceChildren(icon(best.p), h("span", {}, h("b", {}, best.p.name || best.p.label), h("small", {}, best.w.text)));
      chip.onclick = () => placeDialog(best.p, best.w);
    }
    aroundBox.hidden = !near.length;
    aroundList.replaceChildren(...near.slice(0, 6).map(({ p, w }) => h("li", {}, h("button", { type: "button", onclick: () => placeDialog(p, w) },
      icon(p), h("span", {}, h("b", {}, p.name || p.label), h("small", {}, p.name && p.name !== p.label ? `${p.label}, ${w.text}` : w.text))))));
  };
  const lookAround = async () => {
    drawAround();
    if (route.completed_at) return;
    lookForPhoto();
    if (askedAt !== null && Math.abs(askedAt - myKm) < 0.5) return;
    askedAt = myKm;
    clearTimeout(askAgain);
    const answer = await api.surroundings(route, Math.min(myKm, route.total_km)).catch(() => ({ places, pending: true }));
    if (!current()) return;
    if (JSON.stringify(places) !== JSON.stringify(answer.places)) { places = answer.places; map?.places(places); drawAround(); }
    if (answer.pending) askAgain = setTimeout(() => { askedAt = null; lookAround(); }, 2500);
  };
  const lookForPhoto = async () => {
    if (!(following || touring) || photoBusy || (photoAt !== null && Math.abs(photoAt - myKm) < 0.04)) return;
    photoAt = myKm;
    photoBusy = true;
    try {
      const { ready, photo: found } = await api.streetPhoto(route, Math.min(myKm, route.total_km));
      if (!current()) return;
      streetBox.hidden = ready || localStorage.getItem("nostreet") === "1";
      if (!ready) photoAt = Infinity;
      if (!found) { photo.hidden = true; street = null; return; }
      const img = h("img", { src: found.url, alt: "The street near you" });
      await img.decode();
      const by = h("small", {}, `${found.maker}, Mapillary`);
      photo.replaceChildren(img, by);
      photo.onclick = () => streetDialog(found, () => { photo.hidden = true; photoAt = null; lookForPhoto(); });
      photo.hidden = false;
      street = found;
    } catch { photo.hidden = true; street = null; } finally { photoBusy = false; }
  };
  cleanup.push(() => { clearTimeout(askAgain); map?.remove(); map = null; });

  // ---------- the guide: tells you about what you pass while you walk ----------

  const STAYS = 32, PAUSE = 12;    // seconds a story stays, and the least time between two stories
  const seenKey = `seen:${user.id}:${id}`;
  let told = [];
  try { told = JSON.parse(localStorage.getItem(seenKey)) ?? []; } catch { /* start with an empty list */ }
  let touring = false, stories = [], storiesAt = null, storiesAgain, story = null, storyEnds = 0, lastStory = 0, storyBusy = false, street = null, streetName = "", streetNameAt = null;
  const guide = h("aside", { class: "guide", "aria-label": "Guide", "aria-live": "polite", hidden: true });
  const details = h("button", { type: "button", class: "view", hidden: true, onclick: () => tour(!touring) });
  const storyWhere = h("p", { class: "where" });

  /** Show something in the guide, or put it away with null. */
  const present = (key, ...content) => {
    if (guide.dataset.showing === key) return;
    guide.dataset.showing = key ?? "";
    guide.hidden = !key;
    split.classList.toggle("told", Boolean(key));
    guide.replaceChildren(...(key ? [h("div", { class: "scene" }, ...content)] : []));
  };
  const presentStreet = () => {
    if (!street) return present(null);
    const taken = street.taken ? new Date(street.taken).toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : "";
    present(`street ${street.id} ${streetName}`, h("button", { type: "button", class: "photo", "aria-label": "Open the street photo", onclick: photo.onclick }, h("img", { src: street.url, alt: "" })),
      h("div", { class: "words" }, h("h2", {}, streetName || "The street around you"), h("p", { class: "credit" }, `${taken ? `Photo from ${taken}` : "Photo"} by ${street.maker}, Mapillary, CC BY-SA 4.0`)));
  };
  const presentStory = () => {
    storyWhere.textContent = whereIs(story).text;
    present(`story ${story.article}`, h("button", { type: "button", class: "photo", "aria-label": `Read about ${story.name}`, onclick: () => storyDialog(story) }, h("img", { src: story.photo, alt: "" })),
      h("div", { class: "words" }, h("h2", {}, story.name), storyWhere, h("p", { class: "tale" }, story.story), creditLine(story)),
      h("button", { type: "button", class: "away", "aria-label": "Close this story", onclick: () => { storyEnds = 0; guideStep(); } }, "✕"));
  };
  const lookForStories = async () => {
    if (route.completed_at || (storiesAt !== null && Math.abs(storiesAt - myKm) < 0.5)) return;
    storiesAt = myKm;
    clearTimeout(storiesAgain);
    const answer = await api.upcoming(route, Math.min(myKm, route.total_km)).catch(() => ({ stories, pending: true }));
    if (!current()) return;
    stories = answer.stories;
    if (answer.pending) storiesAgain = setTimeout(() => { storiesAt = null; lookForStories(); }, 6000);
  };
  const lookForStreetName = async () => {
    if (!street || (streetNameAt !== null && Math.abs(streetNameAt - myKm) < 0.1)) return;
    streetNameAt = myKm;
    streetName = await api.streetName(route, Math.min(myKm, route.total_km)).catch(() => null) || "";
  };
  /** Runs every second while you walk. */
  const guideStep = async () => {
    if (!touring) return;
    const now = Date.now();
    if (story && now < storyEnds) { storyWhere.textContent = whereIs(story).text; return; }
    if (story) { story = null; lastStory = now; }
    presentStreet();
    lookForStreetName();
    if (storyBusy || now - lastStory < PAUSE * 1000) return;
    const next = stories.filter(s => !told.includes(s.article) && s.km - myKm < 0.12 && myKm - s.km < 0.08).sort((a, b) => Boolean(b.landmark) - Boolean(a.landmark) || Math.abs(a.km - myKm) - Math.abs(b.km - myKm))[0];
    if (!next) return;
    storyBusy = true;
    told.push(next.article);
    localStorage.setItem(seenKey, JSON.stringify(told.slice(-400)));
    try {  // only show it once its photo is here
      const img = new Image();
      img.src = next.photo;
      await img.decode();
      if (!current() || !touring) return;
      story = next;
      storyEnds = Date.now() + STAYS * 1000;
      presentStory();
    } catch { /* no photo, no story */ } finally { storyBusy = false; }
  };
  /** The walking screen: map, guide and controls, and nothing else. */
  const tour = on => {
    touring = on;
    document.body.classList.toggle("touring", on);
    split.classList.toggle("tour", on);
    details.hidden = !split.classList.contains("moving");
    details.textContent = on ? "Route details" : "Full screen";
    if (on) { scrollTo(0, 0); guideStep(); } else { present(null); story = null; }
    label();
  };
  cleanup.push(() => { clearTimeout(storiesAgain); document.body.classList.remove("touring"); });

  const passedBox = h("section", { class: "stack tight", hidden: true });
  const showPassed = () => {
    if (route.at_km > 0) passedStories(route, 0, route.at_km, list => {
      if (!current()) return false;
      passedBox.hidden = !list.length;
      const all = h("button", { type: "button", class: "quiet", onclick: () => { const d = openDialog(h("h2", {}, "What you passed"), storyList(list), h("button", { type: "button", class: "main", onclick: () => d.close() }, "Close")); } }, `Show all ${list.length}`);
      passedBox.replaceChildren(h("h2", {}, "What you passed"), storyList(list.slice(0, 4)), ...(list.length > 4 ? [h("div", {}, all)] : []));
    });
  };

  const show = at => {
    myKm = at;
    map?.show(at);
    lookAround();
    lookForStories();
    guideStep();
    const next = route.completed_at ? null : route.stops.find(([, stop]) => stop > at + 0.005);
    nextEl.textContent = next ? `Next: ${next[0]} in ${km(next[1] - at)}` : "";
    toGo.textContent = km(route.completed_at ? route.total_km : Math.max(0, route.total_km - at));
    walkedLabel.textContent = `${km(at)} done (${Math.floor(at / route.total_km * 100)}%)`;
    bar.style.width = `${at / route.total_km * 100}%`;
  };
  // While you walk together, the others see you move.
  let toldAt = 0;
  const tellOthers = () => {
    if (!route.together || Date.now() - toldAt < 10000) return;
    toldAt = Date.now();
    api.showLive(id, myKm).catch(() => {});
  };
  const quiet = () => { if (route.together && toldAt) { toldAt = 0; api.showLive(id, null).catch(() => {}); } };

  const saved = async r => {
    if (current()) await go();
    resultDialog(route, r);
  };

  function idle() {
    clearInterval(ticking);
    awake(false);
    quiet();
    show(route.at_km);
    follow(false);
    split.classList.remove("moving");
    tour(false);
    panel.insertBefore(action, afterAction);
    if (route.completed_at) return action.replaceChildren(h("a", { class: "button main", href: "#/new" }, "Plan the next route"));
    action.replaceChildren(h("div", { class: "row even" },
      h("button", { type: "button", class: "main", onclick: e => busy(e.target, null, async () => {
        const elsewhere = belt && belt.route !== id ? belt.route : storedBelt()?.route;
        if (elsewhere && elsewhere !== id) return confirmDialog("You're still walking another route", "Finish or discard that walk first.", "Go to that walk", () => { location.hash = `#/route/${elsewhere}`; });
        if (!hasBluetooth()) return bluetoothDialog(bySpeed);
        belt = { route: id, id: newId(), treadmill: new Treadmill() };
        belt.treadmill.begin();
        withTreadmill(belt.treadmill.choose());
      }) }, "Start walking"),
      h("button", { type: "button", onclick: () => saveWalkDialog(route, "typed", {}, saved) }, "Add a walk")));
  }

  const closeUp = () => {
    awake(true);
    split.classList.add("moving");
    split.append(action);
    tour(true);
    follow(true);
  };
  /** On a phone: opens the buttons that you rarely need while you walk. */
  const moreButton = () => {
    const b = h("button", { type: "button", class: "more", "aria-label": "More buttons", "aria-expanded": "false", onclick: () => {
      b.setAttribute("aria-expanded", String(b.closest(".live").classList.toggle("open")));
    } }, "⋯");
    return b;
  };
  const showPace = (el, kmh) => el.replaceChildren(fmt(kmh), h("small", {}, " km/h"));
  const bySpeed = () => { live.set(id, live.start()); walking(); };
  const clock = s => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

  /** Distance and speed come from the treadmill, over this device's own Bluetooth. */
  function withTreadmill(choosing) {
    closeUp();
    const distance = h("span"), time = h("p", { class: "soft num" }), state = h("p", { class: "state", role: "status" });
    let last = null;
    const problem = errorLine();
    choosing?.catch(e => { problem.textContent = chooseProblem(e); });
    const press = (button, speed) => belt.treadmill.press(button, speed);
    const choose = h("button", { type: "button", class: "main", onclick: () => { problem.textContent = ""; if (!hasBluetooth()) return bluetoothDialog(() => byHand.click()); belt.treadmill.choose().catch(e => { problem.textContent = chooseProblem(e); }); } }, "Connect treadmill");
    const moving = () => ["starting", "running"].includes(last?.belt?.state);
    const finish = h("button", { type: "button", class: "main finish", disabled: true, onclick: () => busy(finish, problem, async () => {
      if (moving()) await press("stop");
      saveWalkDialog(route, "treadmill", { id: last.client_id, km: last.km, ms: last.seconds * 1000 }, r => { letGo(); saved(r); });
    }) }, "Finish");
    const startBelt = h("button", { type: "button", class: "main", onclick: () => confirmDialog("Start the belt?",
      "Put on the safety key and stand beside the belt, not on it. The treadmill counts down and then starts slowly.", "Start belt", () => press("start")) }, "Start belt");
    const stopBelt = h("button", { type: "button", class: "stop", onclick: async () => {  // never disabled, so you can always press again
      problem.textContent = "";
      wanted = null;
      clearTimeout(sending);
      try { await press("stop"); } catch (e) { problem.textContent = e.message; }
    } }, "Stop");
    const pace = h("b", { class: "num" });
    let wanted = null, sending;
    const setPace = kmh => {
      wanted = Math.round(Math.min(last.belt.highest, Math.max(last.belt.lowest, kmh)) * 10) / 10;
      showPace(pace, wanted);
      clearTimeout(sending);
      sending = setTimeout(async () => {  // wait a moment, so a few quick presses become one change
        problem.textContent = "";
        try { await press("speed", wanted); } catch (e) { problem.textContent = e.message; }
        wanted = null;
      }, 500);
    };
    const step = by => setPace((wanted ?? last.belt.target ?? last.speed) + by);
    const paceBox = h("div", { class: "pace" }, h("div", { class: "speed" },
        h("button", { type: "button", "aria-label": "Slower", onclick: () => step(-0.1) }, "−"), pace,
        h("button", { type: "button", "aria-label": "Faster", onclick: () => step(0.1) }, "+")),
      h("div", { class: "row even presets" }, [3, 4, 5, 6].map(v => h("button", { type: "button", class: "quiet", "aria-label": `${v} km/h`, onclick: () => setPace(v) }, String(v)))));
    cleanup.push(() => clearTimeout(sending));
    const stop = () => { clearInterval(ticking); letGo(); };
    const messages = {
      choose: "Turn the treadmill on, and close its own app: it can only talk to one app at a time. Then press Connect treadmill.",
      searching: "Connecting to the treadmill. Stay close to it, and keep its own app closed.",
      unsupported: "LoopBand doesn't understand this treadmill. Set the speed yourself instead.",
    };
    const byHand = h("button", { type: "button", class: "quiet", onclick: () => {
      const instead = async () => { const { km, seconds } = last ?? { km: 0, seconds: 0 }; stop(); live.set(id, { ...live.start(), km, ms: seconds * 1000 }); walking(); };
      busy(byHand, null, instead);
    } }, "Set the speed myself instead");

    const discard = h("button", { type: "button", class: "quiet danger", onclick: () =>
      confirmDialog("Discard this walk?", "The distance of this walk won't be saved.", "Discard walk", async () => { stop(); idle(); }) }, "Discard");

    function read() {
      if (!current() || !action.contains(finish) || belt?.route !== id) return;
      last = { ...belt.treadmill.reading(), client_id: belt.id };
      keepBelt();
      distance.textContent = fmt(last.km, 2);
      time.textContent = clock(Math.floor(last.seconds));
      const connected = last.status === "connected";
      const now = connected ? last.belt : null;
      startBelt.hidden = !["ready", "paused"].includes(now?.state);
      stopBelt.hidden = !["starting", "running"].includes(now?.state);
      paceBox.hidden = now?.state !== "running";
      if (now && wanted === null) showPace(pace, now.target ?? last.speed);
      box.classList.toggle("moving", moving() && connected);
      finish.textContent = moving() ? "Stop belt and finish" : "Finish";
      discard.hidden = moving();
      const text = !connected ? messages[last.status]
        : now?.state === "fault" ? `${last.name} reports a problem. Check its display and the safety key.`
        : now?.state === "starting" ? "The belt is about to start."
        : last.speed ? `${fmt(last.speed)} km/h on ${last.name}` : `Connected to ${last.name}.${now ? "" : " Start the belt."}`;
      if (state.textContent !== text) state.textContent = text;
      byHand.hidden = connected;
      choose.hidden = !["choose", "unsupported"].includes(last.status);
      finish.disabled = last.km < 0.01;
      show(Math.min(route.total_km, route.at_km + last.km * (conditions?.factor ?? 1)));
      tellOthers();
    }
    const box = h("section", { class: "live", "aria-label": "Walk in progress" },
      h("div", { class: "figures" }, h("p", { class: "big num" }, distance, h("small", {}, " km")), time), paceBox, h("div", { class: "go" }, choose, startBelt, stopBelt, finish), moreButton(),
      h("div", { class: "notes" }, state, problem, h("div", { class: "options" }, byHand, discard)));
    action.replaceChildren(box);
    startBelt.hidden = stopBelt.hidden = paceBox.hidden = true;
    distance.textContent = fmt(0, 2);
    state.textContent = messages.choose;
    clearInterval(ticking);
    read();
    ticking = setInterval(read, 1000);
  }

  function walking() {
    closeUp();
    let w = live.get(id);
    const distance = h("span"), time = h("p", { class: "soft num" }), speed = h("b", { class: "num" });
    const pause = h("button", { type: "button", onclick: () => update({ running: !w.since }) });
    const update = change => { w = live.change(w, change); live.set(id, w); draw(); };
    const faster = by => {
      const next = Math.min(12, Math.max(1, Math.round((w.speed + by) * 10) / 10));
      localStorage.setItem("speed", next);
      update({ speed: next });
    };
    function draw() {
      const n = live.now(w), s = Math.floor(n.ms / 1000);
      distance.textContent = fmt(n.km, 2);
      time.textContent = `${clock(s)}${w.since ? "" : ", paused"}`;
      showPace(speed, w.speed);
      box.classList.toggle("moving", Boolean(w.since));
      pause.textContent = w.since ? "Pause" : "Continue";
      show(Math.min(route.total_km, route.at_km + n.km * (conditions?.factor ?? 1)));
      if (w.since) tellOthers();
    }
    const box = h("section", { class: "live", "aria-label": "Walk in progress" },
      h("div", { class: "figures" }, h("p", { class: "big num" }, distance, h("small", {}, " km")), time),
      h("div", { class: "pace" },
        h("div", { class: "speed" },
          h("button", { type: "button", "aria-label": "Slower", onclick: () => faster(-0.1) }, "−"), speed,
          h("button", { type: "button", "aria-label": "Faster", onclick: () => faster(0.1) }, "+")),
        h("div", { class: "row even presets" }, [3, 4, 5, 6].map(v => h("button", { type: "button", class: "quiet", "aria-label": `${v} km/h`, onclick: () => faster(v - w.speed) }, String(v))))),
      h("div", { class: "go" }, pause,
        h("button", { type: "button", class: "main finish", onclick: () => {
          update({ running: false });
          saveWalkDialog(route, "live", w, r => { live.clear(id); saved(r); });
        } }, "Finish")), moreButton(),
      h("div", { class: "notes" }, h("p", { class: "soft state" }, "Keep this speed the same as your treadmill's."), h("div", { class: "options" }, h("button", { type: "button", class: "quiet danger", onclick: () =>
        confirmDialog("Discard this walk?", "The distance of this walk won't be saved.", "Discard walk", async () => { live.clear(id); idle(); }) }, "Discard"))));
    action.replaceChildren(box);
    draw();
    clearInterval(ticking);
    ticking = setInterval(draw, 1000);
  }

  const undo = () => confirmDialog("Undo the latest walk?", "You go back to where you were before it, and it disappears from your log.", "Undo walk", async () => {
    await api.undoWalk(id, route.walks[0].id);
    go();
  });
  const remove = () => confirmDialog("Delete this route?", "The route and your place on it are removed. Walks you already made stay in your log.", "Delete route", async () => {
    await api.deleteRoute(id);
    if (belt?.route === id) letGo();
    live.clear(id);
    location.hash = "#/routes";
  });

  const rename = () => {
    const input = h("input", { value: route.title || route.end_name, required: true, maxlength: "60", autocomplete: "off" }), error = errorLine();
    const save = h("button", { class: "main" }, "Save name");
    const d = openDialog(h("h2", {}, "Rename this route"), h("form", { class: "stack", onsubmit: e => {
      e.preventDefault();
      busy(save, error, async () => { await api.renameRoute(id, input.value); d.close(); go(); });
    } }, h("label", {}, "Name", input), error, h("div", { class: "row" }, save, h("button", { type: "button", class: "quiet", onclick: () => d.close() }, "Cancel"))));
  };

  const afterAction = h("span", { hidden: true });
  const panel = h("div", { class: "panel stack" },
    h("div", { class: "sign" }, signText(route, "h1"),
      h("div", { class: "km num" }, toGo, h("small", {}, route.completed_at ? "completed" : "to go"))),
    h("div", {}, h("div", { class: "track" }, bar), h("div", { class: "ends num" }, walkedLabel, h("span", { class: "soft" }, `${km(route.total_km)} in total`)), nextEl, nearEl),
    h("div", { class: "row rating" }, h("span", {}, "Your stars"), starRow(route.title || journey(route), api.starKey(route))),
    action, afterAction,
    route.completed_at || !conditions ? null : windBox(conditions, route.use_weather, clockEl),
    aroundBox, streetBox, passedBox, groupBox,
    route.walks.length ? h("div", { class: "row" }, h("h2", {}, "Walks on this route"), h("button", { type: "button", class: "quiet", onclick: undo }, "Undo latest")) : null,
    route.walks.length ? h("ul", { class: "walks" }, route.walks.map(w => walkRow(w))) : null,
    h("div", { class: "row" }, h("button", { type: "button", class: "quiet", onclick: rename }, "Rename"),
      h("button", { type: "button", class: "quiet danger", onclick: remove }, "Delete route")));
  const split = h("div", { class: "split" }, mapEl, guide, panel);
  main.replaceChildren(split);

  mapEl.append(h("div", { class: "mapbar" }, details, view, kind), scout);
  if (conditions) clockEl.textContent = clockText(weather, here());
  const refresh = setInterval(async () => {  // the sun moves on, and so does the weather
    const c = await api.conditions(route).catch(() => null);
    if (!current()) return;
    weather = c?.weather ?? weather;
    clockEl.textContent = clockText(weather, here());
    setLook();
  }, 3e5);
  cleanup.push(() => clearInterval(refresh));
  label();
  cleanup.push(() => { clearInterval(ticking); awake(false); });
  if (route.together) {
    lookForMates().catch(() => {});
    drawRace().catch(() => {});
    const looking = setInterval(() => lookForMates().catch(() => {}), 5000);
    cleanup.push(() => clearInterval(looking));
  }
  showPassed();
  if (route.completed_at) idle();
  else if (pickUpBelt(id)) withTreadmill();
  else if (live.get(id)) walking();
  else idle();
  useMap(can3d() && localStorage.getItem("map") !== "flat" ? "3d" : "flat");
  if (!route.completed_at && route.at_km > 0) {
    api.nearPlace(route).then(near => { if (near) nearEl.textContent = `You're near ${near}.`; }).catch(() => {});
  }
}

async function logScreen(current) {
  const log = await api.getLog();
  if (!current()) return;
  main.replaceChildren(h("div", { class: "page stack" }, h("div", { class: "row spread" }, h("h1", {}, "Your log"),
      log.walks.length ? h("a", { class: "button", href: `#/year/${log.walks[0].at.slice(0, 4)}` }, "Your year in a picture") : null),
    h("dl", { class: "totals" }, stat("On the treadmill", km(log.total_km)), stat("Time", duration(log.total_minutes)),
      stat("Walks", String(log.walks.length)), stat("Routes completed", String(log.completed))),
    log.walks.length ? h("ul", { class: "walks" }, log.walks.map(w => {
      const name = w.title || journey(w);
      return walkRow(w, [w.route_id ? h("a", { href: `#/route/${w.route_id}` }, h("b", {}, name)) : h("b", {}, name), w.arrived ? ", arrived" : ""]);
    })) : h("div", { class: "empty" }, h("p", {}, "Your walks will be listed here."))));
}

async function yearScreen(current, year) {
  main.replaceChildren(h("div", { class: "page stack" }, h("h1", {}, `Your ${year}`), h("p", { class: "soft", role: "status" }, "Drawing your year. The map takes a few seconds.")));
  const r = await api.yearOf(year);
  if (!current()) return;
  const others = r.years.filter(y => y !== year).map(y => h("a", { class: "button", href: `#/year/${y}` }, String(y)));
  const page = (...content) => main.replaceChildren(h("div", { class: "page stack" }, h("h1", {}, `Your ${year}`), ...content, others.length ? h("div", { class: "row" }, h("span", {}, "Other years:"), others) : ""));
  if (!r.walks) return page(h("p", { class: "empty" }, `You didn't walk with LoopBand in ${year}.`));
  const canvas = await picture(r, r.lines), blob = await new Promise(done => canvas.toBlob(done, "image/png"));
  if (!current()) return;
  const file = new File([blob], `loopband-${year}.png`, { type: "image/png" }), url = URL.createObjectURL(blob);
  cleanup.push(() => URL.revokeObjectURL(url));
  const share = navigator.canShare?.({ files: [file] }) && h("button", { type: "button", class: "main", onclick: () => navigator.share({ files: [file] }).catch(e => { if (e.name !== "AbortError") toast("Sharing didn't work. Save the picture instead."); }) }, "Share picture");
  page(h("img", { class: "year-picture", src: url, alt: `In ${year} you walked ${km(r.km)} in ${r.walks} ${r.walks === 1 ? "walk" : "walks"}, on ${r.days} ${r.days === 1 ? "day" : "days"}. Your longest walk was ${km(r.longest.belt_km)}. Favourite places: ${r.places.slice(0, 3).map(p => `${p.place} (${km(p.km)})`).join(", ")}. A map shows everywhere you walked.` }),
    h("div", { class: "row" }, share, h("a", { class: share ? "button" : "button main", href: url, download: file.name }, "Save picture")),
    h("p", { class: "soft" }, `Your longest walk was on ${day(r.longest.at)}: ${r.longest.place}. All your walks this year took ${duration(r.minutes)}.`));
}

/** What to do for something to wear. titles: {key: title} of the ready-made routes. */
function howToGet({ measure, target }, titles) {
  if (!measure) return "Yours from the start";
  const [kind, what] = measure.split(":"), much = `${target.toLocaleString("en-GB")} km`;
  return kind === "in" ? `Walk ${much} in ${countryName(what)}` : kind === "on" ? `Walk ${much} of ${titles.get(what)}` : kind === "done" ? `Complete ${titles.get(what)}` : `Walk ${much} in total`;
}

/** A thing to wear. Press it to put it on. */
function wearButton(item, changed, note = null) {
  const shown = { body: api.look().body, ...item.slot === "top" ? { pack: "none" } : {}, [item.slot]: item.id }, on = api.look()[item.slot] === item.id;
  const button = h("button", { type: "button", class: item.unlocked ? "" : "locked", disabled: !item.unlocked, "aria-pressed": String(on), "data-slot": item.slot, "data-id": item.id, onclick: () => busy(button, null, async () => {
    await api.wear({ ...api.look(), [item.slot]: item.id });
    changed();
  }) }, walkerPicture(shown), h("b", {}, item.name), note && h("span", { class: "soft" }, note),
    !item.unlocked && item.target > 1 && item.value > 0 ? h("div", { class: "full" }, track(item.value / item.target)) : null);
  return button;
}

async function collectionScreen(current, part = "postcards") {
  const c = await api.collection();
  if (!current()) return;
  const earned = c.achievements.filter(a => a.earned_at).length, extra = c.items.filter(i => i.measure), won = extra.filter(i => i.unlocked).length;
  const body = h("div", { class: "stack" });

  function cards() {
    if (!c.postcards.length) return [h("p", { class: "empty" }, "Every landmark you reach sends you a postcard. Your first one comes with your next walk on a route that has landmarks.")];
    const groups = new Map();
    for (const p of c.postcards) { const code = c.perCountry.has(p.country) ? p.country : null; groups.set(code, [...groups.get(code) ?? [], p]); }
    const own = groups.get(null);
    groups.delete(null);
    const section = (title, count, list, bar) => h("section", { class: "stack" }, h("div", { class: "land" }, h("h2", {}, title), h("span", { class: "soft num" }, count), bar), h("div", { class: "album" }, list.map(postcard)));
    const rest = [...c.perCountry].filter(([code]) => code && !groups.has(code)).sort((a, b) => b[1] - a[1]);
    return [h("p", {}, h("b", { class: "num" }, `${c.postcards.length - (own?.length ?? 0)} of ${c.card_count}`), " postcards from the ready-made routes. Tap one to read the back."), ...[...groups].map(([code, list]) => section(`${flag(code)} ${countryName(code, true)}`, `${list.length} of ${c.perCountry.get(code)}`, list, track(list.length / c.perCountry.get(code)))),
      own ? section("🧭 From your own routes", String(own.length), own, null) : null,
      rest.length ? h("section", { class: "stack" }, h("h2", { class: "gap" }, "Still waiting for you"), h("p", {}, "Walk a ready-made route in these countries to get their postcards."),
        h("ul", { class: "waiting" }, rest.map(([code, n]) => h("li", {}, h("span", { "aria-hidden": "true" }, flag(code)), ` ${countryName(code, true)} `, h("span", { class: "soft num" }, String(n)))))) : null].filter(Boolean);
  }

  function outfits() {
    const mirror = h("div", { class: "mirror" }), portrait = h("div", { class: "portrait" }), list = h("ul", { class: "closet" });
    let slot = SLOTS[0][0];
    const draw = () => {
      mirror.replaceChildren(walkerPicture(api.look(), "Your walker, seen from behind"));
      portrait.replaceChildren(face(user.name, api.look()), h("p", {}, "This is your profile picture. Your friends and the people in your home see it, and your outfit."));
      list.replaceChildren(...c.items.filter(i => i.slot === slot).sort((a, b) => b.unlocked - a.unlocked).map(i => h("li", {}, wearButton(i, draw, i.unlocked ? null : howToGet(i, c.titles)))));
    };
    draw();
    const kind = h("div", { class: "stack tight" }, h("h2", {}, "Your walker"), choices([["woman", "Woman"], ["man", "Man"]], api.look().body, value => busy({}, null, async () => { await api.wear({ ...api.look(), body: value }); draw(); })));
    return [h("p", {}, "This is how you walk on the 3D map. Tap something to wear it. You earned ", h("b", { class: "num" }, `${won} of ${extra.length}`), " extras; the rest are waiting on the ready-made routes."), kind, h("div", { class: "dressing" }, h("div", { class: "stack self" }, mirror, portrait),
      h("div", { class: "stack" }, choices(SLOTS, slot, s => { slot = s; draw(); }), list))];
  }

  function medals() {
    const close = c.achievements.filter(a => !a.earned_at && a.target > 1 && a.value > 0).sort((a, b) => b.value / b.target - a.value / a.target).slice(0, 3);
    const groups = Map.groupBy ? Map.groupBy(c.achievements, a => a.group) : c.achievements.reduce((m, a) => m.set(a.group, [...m.get(a.group) ?? [], a]), new Map());
    return [h("p", {}, "You earned ", h("b", { class: "num" }, `${earned} of ${c.achievements.length}`), "."), close.length ? h("h2", {}, "Almost there") : null, close.length ? h("ul", { class: "badges" }, close.map(badge)) : null,
      ...[...groups].flatMap(([name, list]) => [h("div", { class: "row spread gap" }, h("h2", {}, name), h("span", { class: "soft num" }, `${list.filter(a => a.earned_at).length} of ${list.length}`)),
        h("ul", { class: "badges" }, [...list].sort((a, b) => Boolean(b.earned_at) - Boolean(a.earned_at)).map(badge))])].filter(Boolean);
  }

  const parts = { postcards: cards, outfits, achievements: medals };
  const show = name => { body.replaceChildren(...parts[name]()); history.replaceState(null, "", `#/collection/${name}`); };
  if (!parts[part]) part = "postcards";
  main.replaceChildren(h("div", { class: "page wide stack" }, h("h1", {}, "Your collection"),
    choices([["postcards", "Postcards"], ["outfits", "Outfits"], ["achievements", "Achievements"]], part, show), body));
  show(part);
}

// ---------- the social page ----------

/** A small map of what was shared. It draws itself when it comes into view. */
function sharedMap(place) {
  const canvas = h("canvas", { class: "shared-map", role: "img", "aria-label": `Map of the walk: ${place}` }), W = canvas.width = 900, H = canvas.height = 420;
  let turn = 0;
  const draw = async line => {  // on a canvas of its own, so that an older drawing can't end up on top
    const mine = ++turn, fresh = document.createElement("canvas");
    fresh.width = W;
    fresh.height = H;
    await drawMap(fresh.getContext("2d"), [line], W, H, { margin: 50, closest: 15, line: 9 });
    if (mine === turn) canvas.getContext("2d").drawImage(fresh, 0, 0);
  };
  return { canvas, draw, whenSeen: line => {
    const watch = new IntersectionObserver(seen => { if (seen.some(s => s.isIntersecting)) { watch.disconnect(); draw(line); } }, { rootMargin: "300px" });
    watch.observe(canvas);
  } };
}

/** Choose what to share of a walk: all of it or a part, which postcards, and a few words. */
async function shareDialog(id) {
  const [walk, { friends, home }] = await Promise.all([api.shareable(id), api.friends()]), error = errorLine(), gain = walk.to_km - walk.from_km;
  const map = sharedMap(walk.place), STEPS = 100, length = h("b", { class: "num" }), audience = [...home, ...friends.map(f => f.name)];
  const slider = (name, value) => h("input", { type: "range", min: "0", max: String(STEPS), value: String(value), "aria-label": name });
  const from = slider("Start of the part", 0), to = slider("End of the part", STEPS), note = h("textarea", { rows: "3", maxlength: "500", placeholder: "How was it?" });
  const part = h("input", { type: "checkbox" }), sliders = h("div", { class: "stack tight", hidden: true }, h("label", {}, "From", from), h("label", {}, "To", to));
  const range = () => part.checked ? [walk.from_km + gain * from.value / STEPS, walk.from_km + gain * to.value / STEPS] : [walk.from_km, walk.to_km];
  const cards = walk.cards.map(c => ({ ...c, box: h("input", { type: "checkbox", checked: true }) })), rows = cards.map(c => h("label", { class: "check" }, c.box, h("span", {}, `📮 ${c.name}`)));
  const cardBox = h("fieldset", { class: "stack tight" }, h("legend", {}, "Postcards to show"), rows);
  const inside = c => { const [low, high] = range(); return (c.km > low && c.km <= high + 1e-6) || (c.km === low && low === 0); };
  let drawing;
  const show = () => {
    const [low, high] = range();
    sliders.hidden = !part.checked;
    length.textContent = `${km(walk.belt_km * (high - low) / gain)}${part.checked ? ` of ${km(walk.belt_km)}` : ""}`;
    cards.forEach((c, i) => { rows[i].hidden = !inside(c); });
    cardBox.hidden = !cards.some(inside);
    clearTimeout(drawing);
    drawing = setTimeout(() => map.draw(api.partOf(walk.points, low, high)), 250);
  };
  for (const [one, push] of [[from, () => { if (+from.value > +to.value - 2) { from.value = Math.min(+from.value, STEPS - 2); to.value = Math.max(+to.value, +from.value + 2); } }],
    [to, () => { if (+to.value < +from.value + 2) { to.value = Math.max(+to.value, 2); from.value = Math.min(+from.value, +to.value - 2); } }]]) one.addEventListener("input", () => { push(); show(); });
  part.addEventListener("change", show);
  const send = h("button", { class: "main" }, "Share");
  const d = openDialog(h("h2", {}, "Share this walk"), h("p", {}, `${walk.place}, `, length), map.canvas,
    h("form", { class: "stack", onsubmit: e => { e.preventDefault(); busy(send, error, async () => {
      const [low, high] = range();
      await api.shareWalk(walk, low, high, note.value, cards.filter(c => c.box.checked && inside(c)));
      d.close();
      location.hash === "#/social" ? go() : location.hash = "#/social";
    }); } },
    h("label", { class: "check" }, part, h("span", {}, "Share only a part of it")), sliders, cardBox, h("label", {}, "Your message (optional)", note),
    h("p", { class: "soft" }, audience.length ? `${audience.slice(0, 3).join(", ")}${audience.length > 3 ? ` and ${audience.length - 3} more` : ""} can see this, with the map and the day.` : "Only you see this for now. Add friends on the Social page, and they can see it too."), error,
    h("div", { class: "row" }, send, h("button", { type: "button", class: "quiet", onclick: () => d.close() }, "Cancel"))));
  show();
}

/** Pick one of your latest walks to share. */
async function pickWalkDialog() {
  const walks = (await api.getLog()).walks.filter(w => w.to_km - w.from_km >= 0.005).slice(0, 8);
  const d = openDialog(h("h2", {}, "Which walk?"), walks.length ? h("ul", { class: "around" }, walks.map(w => h("li", {}, h("button", { type: "button", onclick: e => busy(e.currentTarget, null, async () => { await shareDialog(w.id); d.close(); }) },
      h("span", {}, h("b", {}, w.title || journey(w)), h("small", {}, `${day(w.at)}, ${km(w.belt_km)}`)))))) : h("p", {}, "You can share a walk after your first one."),
    h("p", { class: "soft" }, "Older walks have a Share button in your ", h("a", { href: "#/log" }, "log"), "."), h("button", { type: "button", class: "quiet", onclick: () => d.close() }, "Cancel"));
}

const ago = iso => {
  const minutes = (Date.now() - new Date(iso)) / 6e4;
  return minutes < 1 ? "just now" : minutes < 60 ? `${Math.floor(minutes)} min ago` : minutes < 1440 ? `${Math.floor(minutes / 60)} h ago` : day(iso);
};

/** One post on the social page. */
function postCard(p) {
  const again = async () => {  // only this post, so the page stays where it is
    await cheering?.catch(() => {});
    const [now] = await api.feed(p.id + 1);
    now?.id === p.id ? card.replaceWith(postCard(now)) : card.remove();
  };
  const map = sharedMap(p.place), error = errorLine();
  map.whenSeen(p.line);
  let cheered = p.cheered, cheering = null;
  const cheer = h("button", { type: "button", class: "small", onclick: () => busy(cheer, error, async () => { cheering = api.cheer(p.id, !cheered).then(() => { cheered = !cheered; label(); }); await cheering; }) }), who = h("span", { class: "soft" });
  const label = () => {
    const names = [...cheered ? ["You"] : [], ...p.cheers];
    cheer.textContent = p.mine ? `👏 ${names.length}` : cheered ? "👏 Cheered" : "👏 Cheer";
    cheer.setAttribute("aria-pressed", String(cheered));
    who.textContent = names.length ? `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""} cheered` : p.mine ? "No cheers yet" : "";
  };
  label();
  cheer.hidden = p.mine;
  const words = h("input", { maxlength: "500", required: true, autocomplete: "off" }), send = h("button", {}, "Send");
  const act = (title, text, action, work) => () => confirmDialog(title, text, action, async () => { await work(); await again(); });
  const comments = p.comments.map(c => h("li", {}, face(c.name, c.look), h("div", {}, h("p", {}, h("b", {}, c.name), " ", h("span", { class: "soft" }, ago(c.created_at))), h("p", {}, c.words)),
    c.removable ? h("button", { type: "button", class: "quiet small", "aria-label": `Delete the comment by ${c.name}`, onclick: act("Delete this comment?", "It disappears for everyone.", "Delete comment", () => api.deleteComment(c.id)) }, "Delete") : null));
  const cards = p.cards.map(c => c.photo && c.story ? h("li", {}, postcard({ ...c, at: p.walk_at, place: p.place })) : h("li", { class: "plain" }, `📮 ${c.name}`));
  const what = p.whole ? `walked ${km(p.belt_km)}${p.minutes ? ` in ${duration(p.minutes)}` : ""}` : `shared ${km(p.belt_km)} of a walk`;
  const card = h("article", { class: "card stack post" },
    h("div", { class: "row spread byline" }, face(p.name, p.look), h("p", {}, h("b", {}, p.name), ` ${what}`, h("br"), h("span", { class: "soft" }, ago(p.created_at))),
      p.mine ? h("button", { type: "button", class: "quiet small danger", onclick: act("Delete this post?", "It disappears for everyone, with its comments. Your walk stays in your log.", "Delete post", () => api.deletePost(p.id)) }, "Delete") : null),
    p.note ? h("p", { class: "note" }, p.note) : null,
    h("div", {}, map.canvas, h("h2", { class: "post-place" }, p.place), h("p", { class: "soft num" }, `${day(p.walk_at)}, from ${km(p.from_km)} to ${km(p.to_km)} on the route`)),
    cards.length ? h("ul", { class: "album" }, cards) : null,
    h("div", { class: "row" }, cheer, who),
    comments.length ? h("ul", { class: "comments" }, comments) : null,
    h("form", { class: "find", onsubmit: e => { e.preventDefault(); busy(send, error, async () => { await api.addComment(p.id, words.value); await again(); }); } }, h("label", {}, "Comment", words), send), error);
  return card;
}

/** Your friend code, adding a friend, and who your friends are. */
async function friendsDialog(again) {
  const { code, friends } = await api.friends(), error = errorLine(), shown = code.match(/.{4}/g).join("-");
  const input = h("input", { required: true, maxlength: "20", autocomplete: "off", autocapitalize: "characters", placeholder: "ABCD-1234-EF56" }), add = h("button", {}, "Add");
  const copy = h("button", { type: "button", class: "small", onclick: () => busy(copy, null, async () => { await navigator.clipboard.writeText(shown); toast("Copied."); }) }, "Copy");
  const fresh = h("button", { type: "button", class: "quiet", onclick: () => confirmDialog("Make a new friend code?", "The old code stops working. The friends you have stay.", "Make new code", async () => { await api.newFriendCode(); d.close(); friendsDialog(again); }) }, "Make a new code");
  const d = openDialog(h("h2", {}, "Friends"), h("p", {}, "Give this code to a friend, or enter theirs. You then see what the other shares, both ways."),
    h("div", { class: "row" }, h("b", { class: "num code" }, shown), copy),
    h("form", { class: "stack", onsubmit: e => { e.preventDefault(); busy(add, error, async () => { const name = await api.addFriend(input.value); d.close(); toast(`You and ${name} are friends now.`); again(); }); } },
      h("div", { class: "find" }, h("label", {}, "Your friend's code", input), add), error),
    friends.length ? h("ul", { class: "comments" }, friends.map(f => h("li", {}, h("span", { class: "who" }, face(f.name, f.look), h("b", {}, f.name)), h("button", { type: "button", class: "quiet small danger", "aria-label": `Remove ${f.name}`,
      onclick: () => confirmDialog(`Remove ${f.name}?`, "You no longer see what the other shares, both ways.", "Remove friend", async () => { await api.removeFriend(f.id); d.close(); again(); }) }, "Remove")))) : null,
    h("div", { class: "row" }, h("button", { type: "button", class: "main", onclick: () => d.close() }, "Close"), fresh));
}

async function socialScreen(current) {
  const posts = await api.feed();
  if (!current()) return;
  setNews(0);
  const list = h("div", { class: "stack" }, posts.map(postCard));
  const share = h("button", { type: "button", class: "main", onclick: () => busy(share, null, pickWalkDialog) }, "Share a walk");
  const people = h("button", { type: "button", onclick: () => busy(people, null, () => friendsDialog(go)) }, "Friends");
  let last = posts.at(-1)?.id;
  const more = h("button", { type: "button", hidden: posts.length < 10, onclick: () => busy(more, null, async () => {
    const older = await api.feed(last);
    list.append(...older.map(postCard));
    last = older.at(-1)?.id;
    more.hidden = older.length < 10;
  }) }, "Show older posts");
  main.replaceChildren(h("div", { class: "page stack" }, h("div", { class: "row spread" }, h("h1", {}, "Social"), h("div", { class: "row" }, people, share)),
    posts.length ? list : h("div", { class: "empty" }, h("h2", {}, "Nothing shared yet"), h("p", {}, "Share a walk, or a nice part of one, with its map and postcards. Your friends and the people in your home can cheer and comment. Nobody else sees it.")), h("div", {}, more)));
}

/** The number behind Social in the menu. */
function setNews(count) {
  const el = document.querySelector("#news");
  el.hidden = !count;
  el.textContent = count > 9 ? "9+" : String(count);
  el.setAttribute("aria-label", `${count} new`);
}
let newsAt = 0;
function lookForNews() {
  if (!user || document.visibilityState !== "visible" || Date.now() - newsAt < 60000) return;
  newsAt = Date.now();
  api.socialNews().then(setNews).catch(() => {});
}
setInterval(lookForNews, 120000);

async function accountScreen() {
  const home = api.home(), code = home.code.match(/.{4}/g).join("-"), alone = home.people.length < 2;
  const joinError = errorLine(), fileError = errorLine(), passwordError = errorLine();
  const input = h("input", { required: true, maxlength: "20", autocomplete: "off", autocapitalize: "characters", placeholder: "ABCD-1234-EF56" });
  const join = h("button", {}, "Join"), again = async () => { user = await api.start(); go(); };
  const copy = h("button", { type: "button", class: "small", onclick: () => busy(copy, null, async () => { await navigator.clipboard.writeText(code); toast("Copied."); }) }, "Copy");
  const password = h("input", { type: "password", required: true, autocomplete: "new-password" }), savePassword = h("button", {}, "Change password");
  const fresh = h("button", { type: "button", onclick: () => busy(fresh, null, () => recoveryDialog("Your new recovery code")) }, "Make a new code");
  const pick = h("input", { type: "file", accept: ".json,application/json", onchange: () => busy(pick, fileError, async () => {
    const chosen = pick.files[0];
    if (!chosen) return;
    let old;
    try { old = JSON.parse(await chosen.text()); } catch { throw new Error("This isn't a file from the old LoopBand."); }
    const { routes, walks } = await api.bringAlong(old);
    toast(`Added ${routes} ${routes === 1 ? "route" : "routes"} and ${walks} ${walks === 1 ? "walk" : "walks"}.`);
    location.hash = "#/";
  }) });
  main.replaceChildren(h("div", { class: "page stack" }, h("h1", {}, "Account"),
    h("section", { class: "card stack" }, h("p", {}, h("b", {}, user.name), h("br"), h("span", { class: "soft" }, user.email)),
      h("div", {}, h("button", { type: "button", onclick: e => busy(e.target, null, async () => { letGo(); await api.logOut(); user = null; location.hash = "#/"; go(); }) }, "Log out"))),
    h("section", { class: "card stack" }, h("h2", {}, "Your home"),
      h("p", {}, alone ? "Walk with the people you live with: you see each other's distances and can join each other's routes. Give them this code, or enter theirs. Nobody else can see your name or walks."
        : `You share your name, distances and shared routes with ${home.people.filter(n => n !== user.name).join(" and ") || "someone with the same name"}. Nobody else can see them.`),
      h("div", { class: "row" }, h("b", { class: "num code" }, code), copy),
      h("form", { class: "stack", onsubmit: e => { e.preventDefault(); busy(join, joinError, async () => { await api.joinHome(input.value); await again(); }); } },
        h("div", { class: "find" }, h("label", {}, "Join another home with its code", input), join), joinError),
      alone ? null : h("div", {}, h("button", { type: "button", class: "quiet danger", onclick: () => confirmDialog("Leave this home?", "You and the others no longer see each other. You keep your routes and walks.", "Leave home", async () => { await api.leaveHome(); await again(); }) }, "Leave this home"))),
    h("section", { class: "card stack" }, h("h2", {}, "Street photos"),
      h("p", {}, home.street_key ? "Street photos are on." : "Real photos of the street while you walk. It's free, but needs a key from Mapillary."),
      h("div", {}, h("button", { type: "button", onclick: () => streetKeyDialog(go) }, home.street_key ? "Change key" : "Add key"))),
    h("section", { class: "card stack" }, h("h2", {}, "Bring your old walks along"),
      h("p", {}, "Choose the file with the walks from the LoopBand on your computer."), pick, fileError),
    h("form", { class: "card stack", onsubmit: e => { e.preventDefault(); busy(savePassword, passwordError, async () => { await api.changePassword(password.value); password.value = ""; toast("Password changed."); }); } },
      h("h2", {}, "Password"), h("label", {}, "New password", password), passwordError, h("div", {}, savePassword)),
    h("section", { class: "card stack" }, h("h2", {}, "Recovery code"),
      h("p", {}, "With this code you can choose a new password if you forget yours. Making a new code replaces the one you had."),
      h("div", {}, fresh))));
}

// ---------- navigation ----------

async function go() {
  const mine = ++screen, current = () => mine === screen;
  cleanup.forEach(f => f());
  cleanup = [];
  top_.hidden = !user;
  if (!user) { newsAt = 0; setNews(0); return loginScreen(); }
  const [, page = "", id] = location.hash.split("/");
  const tab = page === "year" ? "#/log" : ["log", "collection", "social", "account"].includes(page) ? `#/${page}` : page ? "#/routes" : "#/";
  for (const a of top_.querySelectorAll("a[href^='#/']:not(.brand)")) {
    a.getAttribute("href") === tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  }
  if (page !== "social") lookForNews();
  try {
    if (page === "new") await newScreen(current);
    else if (page === "route") await routeScreen(current, Number(id));
    else if (page === "log") await logScreen(current);
    else if (page === "year") await yearScreen(current, Number(id) || new Date().getFullYear());
    else if (page === "collection") await collectionScreen(current, id);
    else if (page === "social") await socialScreen(current);
    else if (page === "account") await accountScreen();
    else if (page === "routes") await routesScreen(current);
    else await dashboardScreen(current);
  } catch (e) {
    if (!current() || !user) return;
    if (e instanceof api.LoggedOut) return signedOut();
    main.replaceChildren(h("div", { class: "page stack" }, h("p", { class: "error", role: "alert" }, e.message),
      h("div", { class: "row" }, h("button", { type: "button", onclick: go }, "Try again"), h("a", { href: "#/routes" }, "Go to your routes"))));
  }
}

addEventListener("hashchange", () => { document.querySelectorAll("dialog").forEach(d => d.close()); scrollTo(0, 0); go(); });

try { user = await api.start(); } catch (e) { toast(e.message); }
go();
