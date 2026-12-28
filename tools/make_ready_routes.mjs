// Plans the ready-made routes once and saves them:  node tools/make_ready_routes.mjs [cards]
// Reads tools/ready_routes.txt. Routes that are already saved stay as they are, because people
// may be walking them. To plan one again, delete its file in docs/data/routes first.
// Writes docs/data/routes/<key>.json (the line), routes.json (all but the lines) and postcards.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as geo from "../docs/js/geo.js";
import { fetchCards } from "../docs/js/services.js";

const DATA = new URL("../docs/data/", import.meta.url), AGENT = { "User-Agent": "LoopBand/2.0 (treadmill walking website)" };
const read = name => JSON.parse(readFileSync(new URL(name, DATA), "utf8"));
const write = (name, value) => writeFileSync(new URL(name, DATA), JSON.stringify(value) + "\n");
const wait = ms => new Promise(r => setTimeout(r, ms));
globalThis.DOMParser ??= class { parseFromString(s) { return { body: { textContent: s.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;|&#160;/g, " ") } }; } };

async function json(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(90000) });
      if (r.ok || r.status === 400) return await r.json();
      throw new Error(String(r.status));
    } catch (e) { if (attempt === 5) throw e; await wait(5000 * (attempt + 1)); }
  }
}

const routes = [];
for (const line of readFileSync(new URL("ready_routes.txt", import.meta.url), "utf8").split("\n")) {
  if (!line.trim() || line.startsWith("#")) continue;
  const parts = line.replace(/^= /, "").split("|").map(s => s.trim());
  if (line.startsWith("= ")) { const [key, kind, title, about] = parts; routes.push({ key, kind, title, about, stops: [] }); }
  else if (line === "~") routes.at(-1).stops.at(-1).straight = true;
  else if (/^[+~] /.test(line)) (routes.at(-1).stops.at(-1).then ??= []).push({ spot: line.slice(2).split(",").map(Number), jump: line[0] === "~" });
  else routes.at(-1).stops.push({ name: parts[0], article: parts[1], spot: parts[2]?.split(",").map(Number) });
}

/** Give every stop a spot: its own, or that of its Wikipedia article. */
async function locate(stops) {
  const todo = [...new Set(stops.filter(s => !s.spot).map(s => s.article))], spots = new Map();
  for (let i = 0; i < todo.length; i += 40) {
    const { query } = await json(`https://en.wikipedia.org/w/api.php?${new URLSearchParams({ action: "query", titles: todo.slice(i, i + 40).join("|"), redirects: 1, prop: "coordinates", colimit: "max", format: "json", formatversion: 2 })}`);
    const renamed = new Map([...(query.normalized ?? []), ...(query.redirects ?? [])].map(r => [r.from, r.to]));
    for (const title of todo.slice(i, i + 40)) {
      let target = title;
      for (let n = 0; n < 3; n++) target = renamed.get(target) ?? target;
      const c = query.pages.find(p => p.title === target)?.coordinates?.[0];
      c ? spots.set(title, [c.lat, c.lon]) : console.log("NO SPOT", title);
    }
    await wait(1200);
  }
  stops.forEach(s => { s.spot ??= spots.get(s.article); });
}

async function ask(kind, a, b) {
  await wait(1100);
  const data = await json(`https://routing.openstreetmap.de/routed-${kind}/route/v1/${kind}/${[a, b].map(p => `${p[1]},${p[0]}`).join(";")}?overview=full&geometries=geojson`);
  const far = Math.max(...(data.waypoints ?? []).map(w => w.distance)) / 1000;
  if (data.code !== "Ok" || far > 20) return null;
  const r = data.routes[0];
  return { points: geo.measure(r.geometry.coordinates.map(([lon, lat]) => [lat, lon]), r.distance / 1000), far, km: r.distance / 1000 };
}
/** The walking route between two spots. On long journeys the road, where walkers would have to go far
 *  around because the only road is a highway. Where there is no road at all, a straight line. */
async function leg(a, b, journey) {
  const direct = geo.distanceKm(a, b);
  let best = await ask("foot", a, b);
  if (journey && direct > 10 && (!best || best.km > direct * 1.45 || best.far > 4)) {
    const road = await ask("car", a, b);
    if (road && road.far < 7 && (!best || best.far > 4 || road.km < best.km * 0.85)) best = { ...road, road: true };
  }
  return best ?? { points: geo.measure([a, b]), straight: true };
}
/** From one stop to the next, over the spots in between. */
async function between(from, to, journey) {
  const spots = [...from.then ?? [], { spot: to.spot, jump: from.straight }];
  let here = from.spot, all = { points: [], far: 0 };
  for (const { spot, jump } of spots) {
    const part = jump ? { points: geo.measure([here, spot]), far: 0 } : await leg(here, spot, journey), base = all.points.at(-1)?.[2] ?? 0;
    all = { points: all.points.concat(part.points.map(p => [p[0], p[1], p[2] + base])), far: Math.max(all.far, part.far ?? 0), straight: all.straight || part.straight, road: all.road || part.road };
    here = spot;
  }
  return all;
}

// ---------- in which country are you? ----------

let borders;
async function countryAt([lat, lon]) {
  borders ??= (await json("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson")).features.map(f => {
    const shapes = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    return { code: { HK: "CN", MO: "CN" }[f.properties.ISO_A2_EH] ?? f.properties.ISO_A2_EH, shapes: shapes.map(rings => ({ rings, box: rings[0].reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [180, 90, -180, -90]) })) };
  });
  const inside = ring => { let is = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [a, b] = ring[i], [c, d] = ring[j]; if ((b > lat) !== (d > lat) && lon < (c - a) * (lat - b) / (d - b) + a) is = !is; } return is; };
  for (const { code, shapes } of borders) for (const { rings, box } of shapes) {
    if (lon >= box[0] && lon <= box[2] && lat >= box[1] && lat <= box[3] && inside(rings[0]) && !rings.slice(1).some(inside)) return code;
  }
  return null;  // at sea, or just beside a rough coastline
}
/** [[country, from which km], …]. A stretch shorter than a kilometre doesn't count on long routes. */
async function countries(points) {
  const total = points.at(-1)[2], step = Math.max(0.1, total / 6000), found = [];
  for (let km = 0; km <= total; km += step) {
    const code = await countryAt(geo.position(points, km));
    if (code && code !== "-99" && code !== found.at(-1)?.[0]) found.push([code, Math.round(km * 10) / 10]);
  }
  const spans = found.filter(([, km], i) => (found[i + 1]?.[1] ?? total) - km > Math.min(2, total / 20));
  return spans.filter(([code], i) => code !== spans[i - 1]?.[0]).map(([code, km], i) => [code, i ? km : 0]);
}

// ---------- go ----------

mkdirSync(new URL("routes/", DATA), { recursive: true });
const saved = read("routes.json"), result = new Map(saved.map(r => [r.key, r]));
for (const r of saved) if (r.points) {  // from before every line had its own file
  write(`routes/${r.key}.json`, r.points);
  result.set(r.key, { key: r.key, kind: r.points.at(-1)[2] < 25 ? "sights" : "journey", title: r.title, about: r.about, stops: r.stops, total_km: r.points.at(-1)[2], shape: geo.shape(r.points), countries: await countries(r.points) });
}
for (const key of result.keys()) if (!existsSync(new URL(`routes/${key}.json`, DATA))) result.delete(key);
const only = process.argv[3]?.split(","), todo = process.argv[2] === "cards" ? [] : routes.filter(r => !existsSync(new URL(`routes/${r.key}.json`, DATA)) && (!only || only.includes(r.key)));
await locate(todo.flatMap(r => r.stops));
for (const r of todo) {
  if (r.stops.some(s => !s.spot)) { console.log("SKIPPED", r.key); continue; }
  let points = [], notes = [];
  const passed = [[r.stops[0].name, 0, r.stops[0].article]];
  try {
    for (let i = 1; i < r.stops.length; i++) {
      const [a, b] = [r.stops[i - 1], r.stops[i]], { points: part, straight, road, far } = await between(a, b, r.kind === "journey"), base = points.at(-1)?.[2] ?? 0;
      const direct = geo.distanceKm(a.spot, b.spot), length = part.at(-1)[2];
      if (straight || length > direct * 1.9 + 0.5 || far > (r.kind === "sights" ? 0.3 : 3)) notes.push(`   ${a.name} > ${b.name}: ${length.toFixed(1)} km, direct ${direct.toFixed(1)}${straight ? " STRAIGHT" : road ? " by road" : ""}, off road ${far?.toFixed(2)}`);
      points = points.concat(part.map(p => [p[0], p[1], p[2] + base]));
      passed.push([b.name, Math.round((base + length) * 100) / 100, b.article]);
    }
  } catch (e) { console.log("FAILED", r.key, e.message); continue; }
  const total = points.at(-1)[2];
  let tolerance = total < 50 ? 0.008 : total < 1000 ? 0.012 : 0.02, line = geo.simplify(points, tolerance);
  while (line.length > 16000) line = geo.simplify(line, tolerance *= 1.5);
  line = line.map(p => [Number(p[0].toFixed(5)), Number(p[1].toFixed(5)), Number(p[2].toFixed(3))]);
  passed.at(-1)[1] = line.at(-1)[2];  // exactly, or its postcard would never arrive
  write(`routes/${r.key}.json`, line);
  result.set(r.key, { key: r.key, kind: r.kind, title: r.title, about: r.about, stops: passed, total_km: line.at(-1)[2], shape: geo.shape(line), countries: await countries(line) });
  write("routes.json", [...result.values()]);
  console.log(`${r.key}: ${total.toFixed(1)} km, ${line.length} points, ${result.get(r.key).countries.map(c => c[0]).join(" ")}`);
  notes.forEach(n => console.log(n));
}
write("routes.json", [...result.values()]);

// Articles that open with a map, or without a picture: another photo from the same article.
const PHOTOS = {
  "Praça do Comércio": "Praça do Comércio from Arco Triunfal da Rua Augusta 34.jpg",
  "Bellagio (resort)": "Bellagio Fountains at night.jpg",
  "Chapultepec Castle": "Castillo Chapultepec Castle.jpg",
  "Tok, Alaska": "Downtown Tok Alaska.jpg",
  "Liard River Hot Springs Provincial Park": "Alpha pool at Liard River Hotsprings, British Columbia.JPG",
  "Panama Canal": "Agua Clara Locks 09 2019 0822.jpg",
  "Hand of the Desert": "ManodelDesierto(Panoramica).jpg",
  "Madaba Map": "Madaba map.jpg",
  "Cape Agulhas": "AgulhasLighthouse.jpg",
  "Loch Ard Gorge": "Loch Ard Gorge. Aust.jpg",
};
async function addPhoto(card, file) {
  const { query } = await json(`https://en.wikipedia.org/w/api.php?${new URLSearchParams({ action: "query", format: "json", formatversion: 2, titles: `File:${file}`, prop: "imageinfo", iiprop: "extmetadata|url", iiurlwidth: 960, iiextmetadatafilter: "Artist|LicenseShortName" })}`);
  const info = query.pages[0].imageinfo?.[0], meta = k => new DOMParser().parseFromString(info.extmetadata?.[k]?.value ?? "").body.textContent.replace(/\s+/g, " ").trim();
  if (!info) return console.log("NO FILE:", file);
  Object.assign(card, { photo: info.thumburl.split("?")[0], photo_page: info.descriptionurl, maker: (meta("Artist") || "Unknown").slice(0, 80), licence: meta("LicenseShortName") || "see source" });
  await wait(2500);
}

const cards = read("postcards.json"), titles = [...new Set([...result.values()].flatMap(r => r.stops.map(s => s[2])))].filter(t => !cards[t]?.photo);
const save = () => writeFileSync(new URL("postcards.json", DATA), JSON.stringify(Object.fromEntries(Object.entries(cards).sort(([a], [b]) => a < b ? -1 : 1))).replaceAll('},"', '},\n"') + "\n");
for (let i = 0; i < titles.length; i += 20) {
  Object.assign(cards, await fetchCards(titles.slice(i, i + 20), true));
  save();
}
const used = new Set([...result.values()].flatMap(r => r.stops.map(s => s[2])));
for (const t of Object.keys(cards)) if (!used.has(t)) delete cards[t];
for (const [t, file] of Object.entries(PHOTOS)) if (cards[t] && !cards[t].photo) await addPhoto(cards[t], file);
for (const t of used) {
  if (cards[t] && (cards[t].story.length < 60 || /\b(St|Mt|Dr)\.$/.test(cards[t].story))) cards[t].story = (await fetchCards([t], true, "en", 4))[t].story;  // the first sentence was cut off at an abbreviation
  if (!cards[t]?.photo || cards[t].story.length < 60) console.log("NO CARD, PHOTO OR STORY:", t);
}
save();

for (const line of readFileSync(new URL("route_photos.txt", import.meta.url), "utf8").split("\n")) {
  if (!line.trim() || line.startsWith("#")) continue;
  const [key, article, at] = line.split("|").map(s => s.trim()), { photo, photo_page, maker, licence } = cards[article] ?? {}, route = result.get(key);
  if (route && photo) route.photo = { photo, photo_page, maker, licence, ...at ? { at } : {} };
}
for (const r of result.values()) if (!r.photo) console.log("NO PHOTO, add it to route_photos.txt:", r.key);
write("routes.json", [...result.values()]);
console.log("done");
