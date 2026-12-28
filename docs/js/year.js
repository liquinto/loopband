// Your year in review: the numbers, and the picture of them that you can share.
import { streaks } from "./achievements.js";
import * as geo from "./geo.js";

/** Everything the picture tells about one year. walks: oldest first, as in api.js. */
export function review(walks, year, cards = []) {
  const mine = walks.filter(w => w.at.startsWith(`${year}-`)), months = Array(12).fill(0), routes = new Map();
  for (const w of mine) {
    months[Number(w.at.slice(5, 7)) - 1] += w.belt_km;
    const r = routes.get(w.line) ?? { line: w.line, place: w.place, emoji: w.emoji, km: 0, parts: [] };
    r.km += w.belt_km;
    r.parts.push([w.from_km, w.to_km]);
    routes.set(w.line, r);
  }
  const places = new Map();  // the same place walked twice counts once
  for (const r of routes.values()) places.set(r.place, { place: r.place, emoji: r.emoji, km: (places.get(r.place)?.km ?? 0) + r.km });
  const days = [...new Set(mine.map(w => w.at.slice(0, 10)))];
  return {
    year, walks: mine.length, months, days: days.length, streak: days.length ? streaks(days, days.at(-1))[1] : 0,
    km: mine.reduce((sum, w) => sum + w.belt_km, 0), minutes: mine.reduce((sum, w) => sum + (w.minutes ?? 0), 0),
    longest: mine.reduce((best, w) => w.belt_km > (best?.belt_km ?? 0) ? w : best, null),
    arrived: mine.filter(w => w.arrived).length, postcards: cards.filter(c => c.at.startsWith(`${year}-`)).length,
    places: [...places.values()].sort((a, b) => b.km - a.km), routes: [...routes.values()],
  };
}

/** The part of a line between two distances. */
export const cut = (line, from, to) => [geo.position(line, from), ...line.filter(p => p[2] > from && p[2] < to).map(p => p.slice(0, 2)), geo.position(line, to)];

const TILE = 256, CLOSEST = 12;  // no closer, so that the picture doesn't show a street where someone lives
const across = lon => (lon + 180) / 360;
const down = lat => { const s = Math.sin(lat * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };

/** Which map tiles fill a box around these places, and where a place lands in it. */
export function frame(places, width, height, margin = 70, closest = CLOSEST) {
  const xs = places.map(p => across(p[1])), ys = places.map(p => down(p[0]));
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const size = Math.min(TILE * 2 ** closest, (width - 2 * margin) / Math.max(x1 - x0, 1e-9), (height - 2 * margin) / Math.max(y1 - y0, 1e-9));  // pixels for the whole world
  const zoom = Math.max(0, Math.min(closest, Math.round(Math.log2(size / TILE)))), step = size / 2 ** zoom, count = 2 ** zoom;
  const left = (x0 + x1) / 2 * size - width / 2, top = (y0 + y1) / 2 * size - height / 2, tiles = [];
  for (let y = Math.max(0, Math.floor(top / step)); y < Math.min(count, (top + height) / step); y++) {
    for (let x = Math.floor(left / step); x < (left + width) / step; x++) {
      tiles.push({ url: `https://tile.openstreetmap.org/${zoom}/${(x % count + count) % count}/${y}.png`, x: x * step - left, y: y * step - top, size: step });
    }
  }
  return { tiles, at: ([lat, lon]) => [across(lon) * size - left, down(lat) * size - top] };
}

const load = url => new Promise(done => {
  const img = new Image();
  img.crossOrigin = "anonymous";
  const late = setTimeout(() => done(null), 8000);
  img.onload = () => { clearTimeout(late); done(img); };
  img.onerror = () => { clearTimeout(late); done(null); };
  img.src = url;
});

const BLUE = "#123a7c", RED = "#c8202f", INK = "#14202f", SOFT = "#55647a", GROUND = "#e9eef3";
const number = (n, digits = 0) => n.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const kilometres = n => number(n, n >= 100 ? 0 : 1);

/** Draws a map with these parts of routes, at the top left of where the canvas is now. */
export async function drawMap(c, parts, width, height, { margin, closest, line = 8 } = {}) {
  c.beginPath();
  c.rect(0, 0, width, height);
  c.clip();
  c.fillStyle = "#d5dfe6";
  c.fillRect(0, 0, width, height);
  if (!parts.length) return;
  const { tiles, at } = frame(parts.flat(), width, height, margin, closest), images = await Promise.all(tiles.map(t => load(t.url)));
  images.forEach((img, i) => { const t = tiles[i]; if (img) c.drawImage(img, Math.floor(t.x), Math.floor(t.y), Math.ceil(t.size) + 1, Math.ceil(t.size) + 1); });
  c.fillStyle = "rgba(233,238,243,.45)";
  c.fillRect(0, 0, width, height);
  c.lineCap = c.lineJoin = "round";
  for (const [color, wide] of [["#fff", line * 1.9], [RED, line]]) {
    c.strokeStyle = color;
    c.lineWidth = wide;
    for (const p of parts) { c.beginPath(); p.map(at).forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke(); }
  }
  if (!images.some(Boolean)) return;
  c.font = "500 20px Overpass, sans-serif";
  c.textAlign = "right";
  const credit = "© OpenStreetMap contributors", wide = c.measureText(credit).width + 24;
  c.fillStyle = "rgba(255,255,255,.85)";
  c.fillRect(width - wide, height - 34, wide, 34);
  c.fillStyle = INK;
  c.fillText(credit, width - 12, height - 11);
}

/** The picture, as a canvas. lines holds the points of every route in it. */
export async function picture(r, lines) {
  const W = 1080, H = 1350, EDGE = 60, canvas = document.createElement("canvas"), c = canvas.getContext("2d");
  canvas.width = W;
  canvas.height = H;
  await document.fonts.load("800 40px Overpass").catch(() => {});
  const write = (text, x, y, size, { weight = 800, color = INK, align = "left", width = W } = {}) => {
    c.textAlign = align;
    c.fillStyle = color;
    c.font = `${weight} ${size}px Overpass, sans-serif`;
    if (c.measureText(text).width > width) {
      while (text && c.measureText(`${text}…`).width > width) text = [...text].slice(0, -1).join("");
      text = `${text.trimEnd()}…`;
    }
    c.fillText(text, x, y);
    return c.measureText(text).width;
  };
  c.fillStyle = GROUND;
  c.fillRect(0, 0, W, H);

  const TOP = 290, TALL = 500, parts = r.routes.filter(q => lines.has(q.line)).flatMap(q => q.parts.map(([from, to]) => cut(lines.get(q.line), from, to)));
  c.save();
  c.translate(0, TOP);
  await drawMap(c, parts, W, TALL);
  c.restore();

  // The signpost on top.
  c.fillStyle = BLUE;
  c.beginPath();
  c.moveTo(0, 0); c.lineTo(W - 110, 0); c.lineTo(W - 20, TOP / 2); c.lineTo(W - 110, TOP); c.lineTo(0, TOP);
  c.fill();
  write(`My ${r.year} on LoopBand`, EDGE, 84, 42, { weight: 600, color: "#d5e1f5" });
  const wide = write(kilometres(r.km), EDGE - 6, 232, 170, { color: "#fff" });
  write("km walked", EDGE + wide + 14, 232, 52, { color: "#fff" });

  // The numbers.
  const facts = [["Longest walk", `${kilometres(r.longest.belt_km)} km`], [r.days === 1 ? "Day walked" : "Days walked", number(r.days)],
    r.arrived ? [r.arrived === 1 ? "Route completed" : "Routes completed", number(r.arrived)] : ["Best streak", `${r.streak} ${r.streak === 1 ? "day" : "days"}`], ["Postcards", number(r.postcards)]];
  facts.forEach(([name, value], i) => {
    const x = EDGE + i * (W - 2 * EDGE) / 4;
    write(name, x, 850, 25, { weight: 500, color: SOFT, width: 228 });
    write(value, x, 902, 48, { width: 228 });
  });

  // Favourite places on the left, months on the right.
  c.fillStyle = "#fff";
  c.fillRect(0, 945, W, H - 945);
  write("Favourite places", EDGE, 1008, 32);
  r.places.slice(0, 3).forEach((p, i) => {
    const y = 1074 + i * 84;
    write(`${p.emoji ? `${p.emoji} ` : ""}${p.place}`, EDGE, y, 30, { weight: 700, width: 430 });
    write(`${kilometres(p.km)} km`, EDGE, y + 34, 26, { weight: 500, color: SOFT });
  });
  const left = 570, bottom = 1258, tall = 190, step = (W - EDGE - left) / 12, most = Math.max(...r.months);
  write("Kilometres per month", left, 1008, 32);
  r.months.forEach((km, i) => {
    const high = km ? Math.max(4, km / most * tall) : 0, x = left + i * step, middle = x + step / 2 - 3;
    c.fillStyle = "#dfe6ed";
    c.fillRect(x, bottom, step - 6, 2);
    c.fillStyle = BLUE;
    c.beginPath();
    if (high) c.roundRect(x + 2, bottom - high, step - 10, high, [5, 5, 0, 0]);
    c.fill();
    if (km === most) write(kilometres(km), middle, bottom - high - 10, 24, { align: i > 9 ? "right" : i < 2 ? "left" : "center" });
    write("JFMAMJJASOND"[i], middle, bottom + 32, 24, { weight: 500, color: SOFT, align: "center" });
  });
  return canvas;
}
