// The free outside services: places, walking routes, weather, Wikipedia, map tiles and
// street photos. This device asks them directly. Nominatim, the router and Wikipedia want
// few requests, so those wait for each other, and answers are kept.
import * as geo from "./geo.js";

const PLACES_URL = "https://nominatim.openstreetmap.org";
const ROUTER_URL = "https://routing.openstreetmap.de/routed-foot/route/v1/foot";
const WEATHER_URL = "https://api.open-meteo.com/v1/forecast";
const MAP_URL = "https://tiles.openfreemap.org/planet";
const STREET_URL = "https://graph.mapillary.com/images";

const wait = ms => new Promise(r => setTimeout(r, ms));

/** Lets one request through per gap. */
const throttle = (gap = 1100) => {
  let next = 0;
  return () => {
    const at = Math.max(Date.now(), next);
    next = at + gap;
    return wait(at - Date.now());
  };
};
const placesTurn = throttle(), routerTurn = throttle(), wikiTurn = throttle();

class Cache {
  constructor(minutes, size = 300) { Object.assign(this, { ms: minutes * 6e4, size, items: new Map() }); }
  get(key) {
    const hit = this.items.get(key);
    return hit && Date.now() - hit[0] < this.ms ? hit[1] : undefined;
  }
  put(key, value) {
    this.items.delete(key);
    if (this.items.size >= this.size) this.items.delete(this.items.keys().next().value);
    this.items.set(key, [Date.now(), value]);
  }
}
const places = new Cache(1440), names = new Cache(1440), routes = new Cache(60, 20), weathers = new Cache(15), tiles = new Cache(60, 24), photos = new Cache(60), articles = new Cache(60, 60);

async function getJson(url, params, what, { seconds = 15, headers = {}, accept = () => false } = {}) {
  try {
    const r = await fetch(`${url}?${new URLSearchParams(params)}`, { headers, signal: AbortSignal.timeout(seconds * 1000) });
    if (!r.ok && !accept(r.status)) throw new Error(String(r.status));
    return await r.json();
  } catch { throw new Error(`${what} isn't answering right now. Try again in a minute.`); }
}

export const language = () => (navigator.languages ?? ["en"]).map(l => l.slice(0, 2)).find(l => ["nl", "en", "de", "fr", "es"].includes(l)) ?? "en";

// ---------- places ----------

const TOWNS = ["village", "town", "city", "hamlet", "municipality"], STREETS = ["road", "pedestrian", "square", "footway", "path"];
const first = (address, keys) => keys.map(k => address[k]).find(Boolean) ?? null;

/** A short name for a place: "Utrecht", "Domplein 29, Utrecht" or "Louvre, Paris". */
export function label(place) {
  const address = place.address ?? {}, town = first(address, TOWNS), street = first(address, STREETS), number = address.house_number;
  let name = place.name;
  if (!name || name === number) name = street && number ? `${street} ${number}` : street || town || place.display_name.split(",")[0];
  return town && town !== name ? `${name}, ${town}` : name;
}

export async function findPlaces(query) {
  const key = `${query.toLowerCase()}|${language()}`;
  let found = places.get(key);
  if (!found) {
    await placesTurn();
    const rows = await getJson(`${PLACES_URL}/search`, { q: query, format: "jsonv2", limit: 5, addressdetails: 1, "accept-language": language() }, "The place search");
    found = Array.isArray(rows) ? rows.map(r => ({ name: label(r).slice(0, 100), detail: r.display_name, lat: Number(r.lat), lon: Number(r.lon) })) : [];
    places.put(key, found);
  }
  return found;
}

/** What is at a point, or null. Never fails: it is a nicety. */
async function reverse(lat, lon, zoom, digits, read) {
  const key = [zoom, lat.toFixed(digits), lon.toFixed(digits), language()].join();
  let name = names.get(key);
  if (name === undefined) {
    await placesTurn();
    try {
      const row = await getJson(`${PLACES_URL}/reverse`, { lat: lat.toFixed(5), lon: lon.toFixed(5), format: "jsonv2", zoom, "accept-language": language() }, "The place search", { seconds: 8 });
      name = read(row.address ?? {});
    } catch { return null; }
    names.put(key, name);
  }
  return name || null;
}
/** The village or town at a point. */
export const placeNear = (lat, lon) => reverse(lat, lon, 13, 2, a => first(a, [...TOWNS, "suburb"]) ?? "");
/** "Kerkstraat, Maarssen". */
export const streetNear = (lat, lon) => reverse(lat, lon, 18, 3, a => [first(a, STREETS), first(a, TOWNS)].filter(Boolean).join(", "));

// ---------- routes and weather ----------

/** A walking route as [lat, lon, km] points. */
export async function walkingRoute(start, end) {
  const [a, b] = [start, end].map(p => [p.lon.toFixed(5), p.lat.toFixed(5)].join()), key = `${a};${b}`;
  let points = routes.get(key);
  if (!points) {
    await routerTurn();
    // The router explains a missing route in a 400 answer.
    const data = await getJson(`${ROUTER_URL}/${key}`, { overview: "full", geometries: "geojson" }, "The route planner", { seconds: 60, accept: s => s === 400 });
    if (data.code !== "Ok" || !data.routes?.length) throw new Error("There is no walking route between these two places. Try other places.");
    const best = data.routes[0], coords = best.geometry.coordinates.map(([lon, lat]) => [lat, lon]), total = best.distance / 1000;
    if (total < 0.1 || coords.length < 2) throw new Error("These two places are less than 100 metres apart. Pick places further apart.");
    points = geo.simplify(geo.measure(coords, total), total < 60 ? 0.003 : total < 300 ? 0.008 : 0.025);
    routes.put(key, points);
  }
  return points;
}

/** Weather at a point right now, or null when the service is down. */
export async function currentWeather([lat, lon]) {
  const key = `${lat.toFixed(1)},${lon.toFixed(1)}`;
  let w = weathers.get(key);
  if (!w) {
    try {
      const answer = await getJson(WEATHER_URL, { latitude: lat.toFixed(1), longitude: lon.toFixed(1), timezone: "auto",
        current: "temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,cloud_cover,snow_depth" }, "The weather service", { seconds: 8 });
      const now = answer.current;
      w = { temp: now.temperature_2m, code: now.weather_code, wind_kmh: now.wind_speed_10m, wind_from: now.wind_direction_10m,
        clouds: now.cloud_cover ?? null, snow_m: now.snow_depth ?? null, utc_offset: answer.utc_offset_seconds ?? null };
      if (![w.temp, w.code, w.wind_kmh, w.wind_from].every(Number.isFinite)) return null;
    } catch { return null; }
    weathers.put(key, w);
  }
  return w;
}

// ---------- Wikipedia ----------
// Texts and photos may be reused when the source, maker and licence are named, so every card carries those.

/** patient: wait and try again when Wikipedia says we're too fast. */
async function askWiki(params, patient = false, lang = "en") {
  const query = new URLSearchParams({ action: "query", format: "json", formatversion: 2, origin: "*", ...params });
  const known = articles.get(`${lang} ${query}`);  // so that trying a stretch again only asks what is still missing
  if (known) return known;
  for (let attempt = 0; attempt < (patient ? 6 : 1); attempt++) {
    await wikiTurn();
    let r;
    try { r = await fetch(`https://${lang}.wikipedia.org/w/api.php?${query}`, { headers: { "Api-User-Agent": "LoopBand/2.0 (treadmill walking website)" }, signal: AbortSignal.timeout(20000) }); }
    catch {
      // A browser can't tell "too fast" from "no connection": that answer often lacks the header that lets a page read it.
      if (patient && navigator.onLine !== false && attempt < 3) { await wait(12000); continue; }
      throw new Error("Wikipedia isn't answering right now.");
    }
    if (r.status === 429 && patient) { await wait((Math.min(60, Number(r.headers.get("Retry-After")) || 10) + 1) * 1000); continue; }
    if (!r.ok) throw new Error("Wikipedia isn't answering right now.");
    const answer = (await r.json()).query ?? {};
    articles.put(`${lang} ${query}`, answer);
    return answer;
  }
  throw new Error("Wikipedia is too busy right now.");
}

/** Drop the pronunciations and translations in brackets that open most articles. */
export function tidy(text) {
  for (let before = null; before !== text;) { before = text; text = text.replace(/\s*\([^()]*\)/g, ""); }
  return text.replace(/\s+/g, " ").replace(/\s+([,.;])/g, "$1").trim();
}
/** Text of a bit of HTML. A parsed document doesn't run or load anything. */
const plain = markup => (new DOMParser().parseFromString(markup ?? "", "text/html").body.textContent ?? "").replace(/\s+/g, " ").trim();

/** Maps, flags and coats of arms make poor postcards. */
const isPhoto = file => /\.(jpe?g|png)$/i.test(file ?? "") && !/map|location|flag(?!staff)|coat|wapen|logo|locator/i.test(file);
const secure = (url, host) => { try { const u = new URL(url); return u.protocol === "https:" && (u.hostname === host || u.hostname.endsWith(`.${host}`)) ? u.href : null; } catch { return null; } };

/** {title: card} for Wikipedia articles. Articles that don't exist are left out. */
export async function fetchCards(titles, patient = false, lang = "en", sentences = 2) {
  const cards = {};
  for (let i = 0; i < titles.length; i += 20) {
    const batch = titles.slice(i, i + 20);
    const found = await askWiki({ titles: batch.join("|"), redirects: 1, prop: "extracts|pageimages|info", exintro: 1, explaintext: 1, exsentences: sentences,
      exlimit: 20, piprop: "name|thumbnail", pilimit: 50, pithumbsize: 960, inprop: "url" }, patient, lang);
    const renamed = new Map([...(found.normalized ?? []), ...(found.redirects ?? [])].map(r => [r.from, r.to]));
    const pages = new Map((found.pages ?? []).filter(p => !p.missing).map(p => [p.title, p]));
    const files = [...pages.values()].filter(p => isPhoto(p.pageimage)).map(p => p.pageimage.replaceAll("_", " ")), makers = new Map();
    if (files.length) {
      const info = await askWiki({ titles: files.map(f => `File:${f}`).join("|"), prop: "imageinfo", iiprop: "extmetadata|url", iiextmetadatafilter: "Artist|LicenseShortName|LicenseUrl" }, patient, lang);
      for (const p of info.pages ?? []) if (p.imageinfo) makers.set(p.title.slice(p.title.indexOf(":") + 1), p.imageinfo[0]);
    }
    for (const title of batch) {
      let target = title;
      for (let n = 0; n < 3; n++) target = renamed.get(target) ?? target;
      const page = pages.get(target);
      if (!page) continue;
      const card = { story: tidy(page.extract ?? ""), link: secure(page.fullurl, "wikipedia.org"), photo: null };
      const maker = makers.get((page.pageimage ?? "").replaceAll("_", " ")), photo = secure(page.thumbnail?.source?.split("?")[0], "wikimedia.org");
      if (maker && photo) {
        const meta = k => plain(maker.extmetadata?.[k]?.value);
        Object.assign(card, { photo, photo_page: secure(maker.descriptionurl, "wikimedia.org") ?? secure(maker.descriptionurl, "wikipedia.org"),
          maker: (meta("Artist") || "Unknown").slice(0, 80), licence: meta("LicenseShortName") || "see source" });
      }
      cards[title] = card;
    }
  }
  return cards;
}

const COMMON = new Set("the of de het van der den la le les di del della da do dos el il san saint sint st church kerk castle kasteel huis museum park station and en et e y a in op aan te ridderhofstad slot chateau fort tower toren".split(" "));
/** The words that set a name apart: "Kasteel de Haar" and "De Haar Castle" both give "haar". */
export function words(name) {
  const all = name.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/\(.*?\)|'s\b/g, "").match(/[\p{L}\p{N}_]+/gu) ?? [];
  const rare = all.filter(w => !COMMON.has(w));
  return new Set(rare.length ? rare : all);
}
const within = (a, b) => [...a].every(w => b.has(w));
const spotOf = p => [p.coordinates[0].lat, p.coordinates[0].lon];

/** The card of the Wikipedia article about a place on the map, or null. */
export async function findArticle(name, spot, languages) {
  for (const lang of new Set(languages)) {
    const found = await askWiki({ titles: name, redirects: 1, prop: "coordinates" }, false, lang);
    for (const p of found.pages ?? []) {
      if (p.coordinates && geo.distanceKm(spotOf(p), spot) < 2) return (await fetchCards([p.title], false, lang))[p.title] ?? null;
    }
    const near = await askWiki({ list: "geosearch", gscoord: `${spot[0].toFixed(5)}|${spot[1].toFixed(5)}`, gsradius: 600, gslimit: 50 }, false, lang);
    const wanted = words(name);
    for (const p of near.geosearch ?? []) {  // nearest first
      const title = words(p.title);
      if (within(wanted, title) || within(title, wanted)) return (await fetchCards([p.title], false, lang))[p.title] ?? null;
    }
  }
  return null;
}

const around = (spot, radius, limit) => ({ generator: "geosearch", ggscoord: `${spot[0].toFixed(4)}|${spot[1].toFixed(4)}`, ggsradius: radius, ggslimit: limit,
  prop: "pageimages|coordinates|info", piprop: "name", pilimit: 50, colimit: 50 });

/** [stops, cards] for any route: well-known places with a photo along the way. */
export async function findLandmarks(points, startName, endName) {
  const total = points.at(-1)[2], count = Math.min(10, Math.max(1, Math.round(total / 3))), chosen = new Map();
  for (let i = 0; i < count; i++) {
    const found = await askWiki(around(geo.position(points, total * (i + 0.5) / count), 3000, 30), true);
    const options = (found.pages ?? []).filter(p => isPhoto(p.pageimage) && p.coordinates && !chosen.has(p.title));
    if (!options.length) continue;
    const best = options.reduce((a, b) => (b.length ?? 0) > (a.length ?? 0) ? b : a);  // the longest article is usually the best known place
    chosen.set(best.title, geo.nearest(points, spotOf(best))[0]);
  }
  const cards = chosen.size ? await fetchCards([...chosen.keys()], true) : {};
  // Keep them just inside the route, so that you have to walk to get them.
  const stops = [...chosen].filter(([t]) => cards[t]).map(([t, at]) => [t.replace(/ \(.*\)|, .*/g, ""), Number(Math.min(Math.max(at, 0.02), total - 0.02).toFixed(2)), t]);
  return [[[startName, 0, null], ...stops.sort((a, b) => a[1] - b[1]), [endName, total, null]], cards];
}

const DULL = /^(list|timeline|embassy|murder|death|attack|bombing|battle|siege|liberation|fall|treaty) |station$|\bschool\b|\b(line|street) \d/i;

const APART = 0.05, MOST_STORIES = 32;  // km between two stories, just under a minute of walking; and the most per stretch

/** Which stories to tell: the best ones first, as long as they aren't too close to each other.
 *  options: [title, worth, km]. taken: km of stories there are already. */
export function spread(options, taken = [], most = MOST_STORIES) {
  const chosen = [], spots = [...taken];
  for (const o of [...options].sort((a, b) => b[1] - a[1])) {
    if (spots.length >= most) break;
    if (spots.every(km => Math.abs(o[2] - km) >= APART)) { chosen.push(o); spots.push(o[2]); }
  }
  return chosen;
}

/** Stories for a stretch of route: places with a photo along the way. Many in a city full of
 *  sights, few in the countryside. */
export async function findStories(part, languages) {
  const low = part[0][2], high = part.at(-1)[2], stories = [];
  for (const lang of new Set(languages)) {
    if (stories.length >= (high - low) * 1.5) break;
    const options = new Map(), wide = high - low > 0.8 ? 3 : 1, looks = Array.from({ length: wide }, (_, i) => [low + (high - low) * (i + 0.5) / wide, 700]);
    for (const [km, radius] of looks) {  // grows while it runs
      const found = await askWiki(around(geo.position(part, km), radius, 50), true, lang);
      // Wikipedia gives the 50 nearest. In a city those are all around the corner, so look between as well.
      if (radius > 300 && (found.pages ?? []).length >= 48) for (const by of [-0.23, 0, 0.23]) looks.push([Math.min(high, Math.max(low, km + by)), 260]);
      for (const p of found.pages ?? []) {
        if (!isPhoto(p.pageimage) || !p.coordinates || DULL.test(p.title)) continue;
        const [at, away] = geo.nearest(part, spotOf(p));
        if (away < 0.5) options.set(p.title, [(p.length ?? 0) / (1 + 3 * away), at, spotOf(p)]);
      }
    }
    const chosen = spread([...options].map(([title, [worth, at]]) => [title, worth, at]), stories.map(s => s.km)).map(([title, , at]) => {
      const [lat, lon] = options.get(title)[2];
      return { title, story: { article: lang === "en" ? title : `${lang}:${title}`, name: title.replace(/ \(.*\)|, .*/g, ""), lat, lon, km: Number(at.toFixed(3)) } };
    });
    const found = chosen.length ? await fetchCards(chosen.map(c => c.title), true, lang, 3) : {};
    for (const { title, story } of chosen) {
      const card = found[title];
      if (card?.photo && card.story.length > 40) stories.push({ ...story, ...card });
    }
  }
  return stories;
}

// ---------- what there is to see, read from the tiles of the 3D map ----------
// OpenStreetMap data, served by OpenFreeMap (Mapbox Vector Tile format, points only).

const ZOOM = 14, FAR = 0.7, NEAR = 0.18;  // km: sights are worth a look from further away than cafés
export const STRETCH = 2;                 // km of route that is worked out at once
const MOST = 45;                          // places per stretch

// kind: [icon, what it is called, how far away it may be, needs a name].
// Earlier kinds are kept when there is too much to show.
const KINDS = {
  castle: ["🏰", "Castle", FAR, false], windmill: ["windmill", "Windmill", FAR, false], zoo: ["🦁", "Zoo", FAR, true], museum: ["🏛️", "Museum", FAR, true],
  attraction: ["⭐", "Sight", FAR, true], viewpoint: ["🔭", "Viewpoint", FAR, false], monument: ["🗿", "Monument", FAR, true], ruins: ["🏺", "Ruins", FAR, true],
  peak: ["⛰️", "Hilltop", FAR, true], worship: ["⛪", "Church", FAR, true], water: ["💧", "Water", FAR, true], park: ["🌳", "Park", FAR, true],
  station: ["🚉", "Station", FAR, true], theatre: ["🎭", "Theatre", NEAR, true], farm: ["🐐", "Petting zoo", FAR, true], artwork: ["🎨", "Artwork", NEAR, true],
  ice_cream: ["🍦", "Ice cream", NEAR, true], cafe: ["☕", "Café", NEAR, true], bakery: ["🥐", "Bakery", NEAR, true], pub: ["🍺", "Pub", NEAR, true],
};
const ORDER = Object.keys(KINDS), EVERYDAY = new Set(["water", "park", "station", "theatre", "farm", "artwork", "ice_cream", "cafe", "bakery", "pub"]);
const WORSHIP = { muslim: ["🕌", "Mosque"], jewish: ["🕍", "Synagogue"], hindu: ["🛕", "Temple"], buddhist: ["🛕", "Temple"], sikh: ["🛕", "Temple"], shinto: ["⛩️", "Shrine"] };
const SUBCLASS = { castle: "castle", fort: "castle", ruins: "ruins", archaeological_site: "ruins", museum: "museum", artwork: "artwork", viewpoint: "viewpoint",
  attraction: "attraction", theme_park: "attraction", monument: "monument", zoo: "zoo", aquarium: "zoo", petting_zoo: "farm", station: "station", theatre: "theatre",
  ice_cream: "ice_cream", cafe: "cafe", bakery: "bakery", pub: "pub", park: "park", nature_reserve: "park", garden: "park" };
const MILL = /molen\b|windmill|\bmill\b|^molen |\bmoulin\b|mühle(?!\p{L})/iu;
const decode = data => new TextDecoder().decode(data);

function number(data, at) {
  let value = 0, scale = 1;
  for (;;) {
    const byte = data[at++];
    if (byte === undefined) throw new Error("not a map tile");
    value += (byte & 127) * scale;
    if (byte < 128) return [value, at];
    scale *= 128;
  }
}
function* fields(data) {
  for (let at = 0; at < data.length;) {
    let tag, value, size;
    [tag, at] = number(data, at);
    const type = tag & 7;
    if (type === 0) [value, at] = number(data, at);
    else {
      if (type === 2) [size, at] = number(data, at); else size = type === 1 ? 8 : 4;
      value = data.subarray(at, at + size);
      at += size;
    }
    yield [tag >>> 3, value];
  }
}
const numbers = data => { const result = []; for (let at = 0, v; at < data.length;) { [v, at] = number(data, at); result.push(v); } return result; };
const text = data => { for (const [field, v] of fields(data)) return field === 1 ? decode(v) : null; return null; };  // only texts matter here

/** [[layer, tags, x, y]] with x and y from 0 to 1 within the tile. */
export function readPoints(data, layers) {
  const result = [];
  for (const [field, layer] of fields(data)) {
    if (field !== 3) continue;
    let name = null, extent = 4096;
    const features = [], keys = [], values = [];
    for (const [f, v] of fields(layer)) {
      if (f === 1) { name = decode(v); if (!layers.has(name)) break; }
      else if (f === 2) features.push(v);
      else if (f === 3) keys.push(decode(v));
      else if (f === 4) values.push(v);
      else if (f === 5) extent = v;
    }
    if (!layers.has(name)) continue;
    for (const feature of features) {
      const parts = Object.fromEntries(fields(feature));
      if (parts[3] !== 1 || !parts[4]) continue;
      const [x, y] = numbers(parts[4]).slice(1, 3).map(n => n % 2 ? -(n + 1) / 2 : n / 2);
      if (!(x >= 0 && x < extent && y >= 0 && y < extent)) continue;  // the rest belongs to the tile next to it
      const pairs = parts[2] ? numbers(parts[2]) : [], tags = {};
      for (let i = 0; i + 1 < pairs.length; i += 2) tags[keys[pairs[i]]] = text(values[pairs[i + 1]]);
      result.push([name, tags, x / extent, y / extent]);
    }
  }
  return result;
}

/** [kind, icon, label, name], or null when it isn't worth showing. */
export function describe(layer, tags) {
  let name = tags.name || null;
  if (name && /(?![\u0000-\u024f])\p{L}/u.test(name)) name = tags["name:en"] || tags["name:latin"] || name;
  let kind = { water_name: "water", park: "park", mountain_peak: "peak" }[layer];
  if (layer === "poi") kind = tags.class === "place_of_worship" ? "worship" : SUBCLASS[tags.subclass];
  if (name && ["attraction", "museum", "monument", "viewpoint"].includes(kind) && MILL.test(name)) kind = "windmill";
  if (!kind) return null;
  let [icon, title, , named] = KINDS[kind];
  if (kind === "worship") [icon, title] = WORSHIP[tags.subclass] ?? [icon, title];
  return named && !name ? null : [kind, icon, title, name];
}

let tileAddress = null;
async function tilePlaces(x, y) {
  const key = `${x},${y}`;
  let found = tiles.get(key);
  if (!found) {
    tileAddress ??= (await getJson(MAP_URL, {}, "The map service")).tiles[0];
    const r = await fetch(tileAddress.replace("{z}", ZOOM).replace("{x}", x).replace("{y}", y), { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error("The map service isn't answering right now.");
    found = [];
    for (const [layer, tags, px, py] of readPoints(new Uint8Array(await r.arrayBuffer()), new Set(["poi", "water_name", "park", "mountain_peak"]))) {
      const what = describe(layer, tags), n = Math.PI * (1 - 2 * (y + py) / 2 ** ZOOM);
      if (what) found.push([...what, Number((Math.atan(Math.sinh(n)) * 180 / Math.PI).toFixed(5)), Number(((x + px) / 2 ** ZOOM * 360 - 180).toFixed(5))]);
    }
    tiles.put(key, found);
  }
  return found;
}

/** The map tiles within sight of a stretch. */
export function tilesOf(part) {
  const found = new Map(), n = 2 ** ZOOM;
  for (let km = part[0][2]; km < part.at(-1)[2] + 0.25; km += 0.25) {
    const [lat, lon] = geo.position(part, km);
    for (const north of [-FAR, 0, FAR]) for (const east of [-FAR, 0, FAR]) {
      const a = (lat + north / 111.32) * Math.PI / 180, o = lon + east / (111.32 * Math.cos(lat * Math.PI / 180));
      const x = ((Math.floor((o + 180) / 360 * n) % n) + n) % n, y = Math.floor((1 - Math.asinh(Math.tan(a)) / Math.PI) / 2 * n);
      found.set(`${x},${y}`, [x, y]);
    }
  }
  return [...found.values()];
}

/** The most interesting places, spread out along the stretch. */
export function pick(all, part) {
  const middle = geo.position(part, (part[0][2] + part.at(-1)[2]) / 2), found = [], chosen = [];
  for (const [kind, icon, title, name, lat, lon] of all) {
    if (geo.distanceKm(middle, [lat, lon]) > STRETCH / 2 + FAR) continue;
    const [at, away] = geo.nearest(part, [lat, lon]);
    if (away <= KINDS[kind][2]) found.push([away, { id: `${kind}:${lat},${lon}`, kind, icon, label: title, name, lat, lon, km: Number(at.toFixed(3)) }]);
  }
  const rank = ([away, p]) => (EVERYDAY.has(p.kind) ? 1e6 : 0) + (p.name ? 0 : 1e3) + away + ORDER.indexOf(p.kind) * 0.03;
  for (const [, p] of found.sort((a, b) => rank(a) - rank(b))) {
    const room = EVERYDAY.has(p.kind) ? 0.12 : 0.05;
    if (chosen.length < MOST && !chosen.some(c => (p.name && p.name === c.name) || geo.distanceKm([p.lat, p.lon], [c.lat, c.lon]) < room)) chosen.push(p);
  }
  return chosen;
}

export async function findAround(part) {
  const lists = [];
  for (const [x, y] of tilesOf(part)) lists.push(...await tilePlaces(x, y));
  return pick(lists, part);
}

// ---------- street photos ----------

const streetHost = url => secure(url, "fbcdn.net") ?? secure(url, "mapillary.com");

async function askStreet(key, params) {
  let r;
  try { r = await fetch(`${STREET_URL}?${new URLSearchParams(params)}`, { headers: { Authorization: `OAuth ${key}` }, signal: AbortSignal.timeout(12000) }); }
  catch { throw new Error("Mapillary isn't answering right now. Try again in a minute."); }
  const answer = await r.json().catch(() => ({}));
  if ([400, 401, 403].includes(r.status) || answer.error?.code === 190) throw new Error("Mapillary doesn't accept this key. Copy the client token again.");
  if (!r.ok) throw new Error("Mapillary isn't answering right now. Try again in a minute.");
  return answer.data ?? [];
}

/** Fails when Mapillary doesn't accept the key. */
export const testStreetKey = key => askStreet(key, { lat: 52.0907, lng: 5.1214, radius: 50, limit: 1, fields: "id" });

/** The photo that looks most like your own view: close by, looking ahead, recent. */
export function choosePhoto(list, spot, heading) {
  const newest = Math.max(0, ...list.map(p => p.captured_at ?? 0));
  let best = null, lowest = Infinity;
  for (const p of list) {
    const place = p.computed_geometry ?? p.geometry, angle = p.computed_compass_angle ?? p.compass_angle;
    if (!streetHost(p.thumb_1024_url) || !place || angle === undefined || angle === null) continue;
    const turned = Math.abs((((angle - heading + 180) % 360) + 360) % 360 - 180), metres = geo.distanceKm(spot, [place.coordinates[1], place.coordinates[0]]) * 1000;
    const score = turned / 30 + metres / 25 + (newest - (p.captured_at ?? 0)) / 3.156e10 / 4 + (p.is_pano ? 4 : 0);
    if (score < lowest) { best = p; lowest = score; }
  }
  return best;
}

export async function streetPhoto(key, spot, heading) {
  const place = [spot[0].toFixed(4), spot[1].toFixed(4), Math.round(heading / 45) % 8].join();
  let answer = photos.get(place);
  if (answer === undefined) {
    const p = choosePhoto(await askStreet(key, { lat: spot[0].toFixed(5), lng: spot[1].toFixed(5), radius: 50, limit: 50,
      fields: "id,thumb_1024_url,computed_compass_angle,compass_angle,computed_geometry,geometry,captured_at,is_pano,creator" }), spot, heading);
    answer = p && { id: String(p.id), url: p.thumb_1024_url, taken: p.captured_at, maker: p.creator?.username || "Unknown" };
    photos.put(place, answer);
  }
  return answer;
}
