// The two ways to see a route: a flat map (Leaflet) and a 3D map (MapLibre).
// Both views offer the same functions, so the route screen doesn't care which one it has.
import { Air, air, paint, treeColours } from "./sky.js";

const STYLE = "https://tiles.openfreemap.org/styles/liberty";
const WEATHER = 'Weather by <a href="https://open-meteo.com/">Open-Meteo</a>';
const rad = Math.PI / 180;

/** The point at a distance along the route, and where it sits in the list. */
export function pointAt(points, at) {
  let low = 0, high = points.length - 1;
  if (at <= 0) return [points[0].slice(0, 2), 0];
  if (at >= points[high][2]) return [points[high].slice(0, 2), high];
  while (high - low > 1) { const mid = (low + high) >> 1; points[mid][2] <= at ? low = mid : high = mid; }
  const [a, b] = [points[low], points[high]];
  const t = b[2] > a[2] ? (at - a[2]) / (b[2] - a[2]) : 0;
  return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], low];
}

/** Metres east and north from a to b. */
export const offset = (a, b) => [(b[1] - a[1]) * 111320 * Math.cos(a[0] * rad), (b[0] - a[0]) * 111320];

/** The compass direction you walk in. */
export function heading(points, at) {
  const end = points.at(-1)[2], from = Math.max(0, Math.min(at, end - 0.04));
  const [x, y] = offset(pointAt(points, Math.max(0, from - 0.008))[0], pointAt(points, Math.min(end, from + 0.04))[0]);
  return (Math.atan2(x, y) / rad + 360) % 360;
}

const labels = list => {  // walkers at the same spot get their names stacked
  let previous = null, stacked = 0;
  return [...list].sort((a, b) => a.at_km - b.at_km).map(m => {
    stacked = previous !== null && m.at_km - previous < 0.05 ? stacked + 1 : 0;
    previous = m.at_km;
    const el = document.createElement("div"), flag = document.createElement("b");
    flag.textContent = m.name;
    flag.style.bottom = `${10 + stacked * 30}px`;
    el.append(flag);
    return [m, el];
  });
};

const MILL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 11h6l2 11H7z" fill="#8a5a36"/><path d="M8.6 11a3.4 3.4 0 0 1 6.8 0z" fill="#5d3b22"/><g stroke="#123a7c" stroke-width="2" stroke-linecap="round"><path d="M4 2.5 20 18.5M20 2.5 4 18.5"/></g></svg>';
export function icon(place) {
  const el = document.createElement("span");
  el.className = "icon";
  if (place.icon === "windmill") el.innerHTML = MILL;
  else el.textContent = place.icon;
  return el;
}

function pin(place, open) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "spot";
  el.title = place.name || place.label;
  el.setAttribute("aria-label", el.title);
  el.append(icon(place));
  el.addEventListener("click", e => { e.stopPropagation(); open(place); });
  return el;
}

// ---------- flat ----------

export function makeMap(el) {
  const map = L.map(el, { preferCanvas: true }).setView([52.1, 5.3], 7);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: `© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · <a href="https://www.openstreetmap.org/fixthemap">Fix the map</a> · ${WEATHER}`,
  }).addTo(map);
  const watch = new ResizeObserver(() => map.invalidateSize());
  watch.observe(el);
  map.on("unload", () => watch.disconnect());
  return map;
}

export function drawRoute(map, points) {
  const line = points.map(p => p.slice(0, 2));
  L.polyline(line, { color: "#fff", weight: 9, interactive: false }).addTo(map);
  L.polyline(line, { color: "#123a7c", weight: 5, interactive: false }).addTo(map);
  const done = L.polyline([], { color: "#c8202f", weight: 5, interactive: false }).addTo(map);
  for (const end of [line[0], line.at(-1)]) {
    L.circleMarker(end, { radius: 7, color: "#123a7c", weight: 4, fillColor: "#fff", fillOpacity: 1, interactive: false }).addTo(map);
  }
  const walker = L.marker(line[0], { icon: L.divIcon({ className: "walker", html: "<span></span>", iconSize: [24, 24] }), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(map);
  map.fitBounds(L.latLngBounds(line), { padding: [30, 30], animate: false });
  return at => {
    const [here, i] = pointAt(points, at);
    walker.setLatLng(here);
    done.setLatLngs([...line.slice(0, i + 1), here]);
    return here;
  };
}

export function flatView(box, points, { dragged, open }) {
  const el = document.createElement("div");
  el.className = "canvas";
  box.append(el);
  const map = makeMap(el), move = drawRoute(map, points), bounds = L.latLngBounds(points.map(p => p.slice(0, 2)));
  const weather = new Air(box);
  let here = points[0].slice(0, 2), following = false, spots = [], mates = [], shown = [], ghost = null;
  map.on("dragstart", () => { following = false; dragged(); });
  const pins = () => {
    shown.splice(0).forEach(p => p.remove());
    if (map.getZoom() < 14) return;
    shown = spots.map(p => {
      const el = pin(p, open);
      return L.marker([p.lat, p.lon], { icon: L.divIcon({ className: "", html: el, iconSize: [36, 36] }), keyboard: false }).addTo(map);
    });
  };
  map.on("zoomend", pins);
  return {
    kind: "flat",
    show(at) {
      const before = here;
      here = move(at);
      if (following && String(before) !== String(here)) map.panTo(here, { animate: true, duration: 0.9, easeLinearity: 1 });
    },
    follow(on) {
      following = on;
      on ? map.setView(here, 16, { animate: false }) : map.fitBounds(bounds, { padding: [30, 30], animate: false });
    },
    mates(list) {
      mates.forEach(p => p.remove());
      mates = labels(list).map(([m, el]) => L.marker(pointAt(points, m.at_km)[0], { icon: L.divIcon({ className: "mate", html: el, iconSize: [16, 16] }), interactive: false, keyboard: false, zIndexOffset: 900 }).addTo(map));
    },
    ghost(km) {  // null takes it away
      if (km === null) { ghost?.remove(); ghost = null; return; }
      ghost ??= L.marker(here, { icon: L.divIcon({ className: "walker ghost", html: "<span></span>", iconSize: [24, 24] }), interactive: false, keyboard: false, zIndexOffset: 800 }).addTo(map);
      ghost.setLatLng(pointAt(points, km)[0]);
    },
    places(list) { spots = list; pins(); },
    look(look) {
      weather.look = look;
      el.style.setProperty("--night", look.night);
      el.classList.toggle("night", look.night > 0);
    },
    remove() { weather.remove(); map.remove(); el.remove(); },
  };
}

// ---------- 3D ----------

export const can3d = () => {
  try { return Boolean(document.createElement("canvas").getContext("webgl2")); } catch { return false; }
};

// Seen from behind, because the map turns in the direction you walk.
const WALKER = `<svg viewBox="0 0 40 72" aria-hidden="true">
  <ellipse cx="20" cy="68" rx="13" ry="3.4" fill="#0c2958" opacity=".28"/>
  <g class="leg"><path d="M16.5 42v23" stroke="#1d2b45" stroke-width="6.5" stroke-linecap="round"/><path d="M14 66h5" stroke="#fff" stroke-width="4.5" stroke-linecap="round"/></g>
  <g class="leg two"><path d="M23.5 42v23" stroke="#1d2b45" stroke-width="6.5" stroke-linecap="round"/><path d="M21 66h5" stroke="#fff" stroke-width="4.5" stroke-linecap="round"/></g>
  <g class="arm two"><path d="M10 24 7 40" stroke="#a31624" stroke-width="5.5" stroke-linecap="round"/><circle cx="6.8" cy="42" r="2.8" fill="#e8b48f"/></g>
  <g class="arm"><path d="M30 24l3 16" stroke="#a31624" stroke-width="5.5" stroke-linecap="round"/><circle cx="33.2" cy="42" r="2.8" fill="#e8b48f"/></g>
  <rect x="10" y="19" width="20" height="26" rx="7" fill="#c8202f"/>
  <rect x="13" y="22" width="14" height="17" rx="4" fill="#f2a900"/><path d="M13 30h14" stroke="#b87f00" stroke-width="1.6"/>
  <circle cx="20" cy="10" r="7.5" fill="#e8b48f"/><path d="M12.2 10.500a7.8 7.8 0 1 1 15.6 0c0 3-3 4.5-7.8 4.500s-7.8-1.5-7.8-4.500z" fill="#4a3324"/>
</svg>`;

let library, base;  // kept, so switching back to 3D is quick
async function load() {
  if (!library) {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = new URL("../vendor/maplibre-gl.css", import.meta.url).href;
    document.head.prepend(css);
    const found = await import("../vendor/maplibre-gl.js");
    found.setWorkerUrl(new URL("../vendor/maplibre-gl-worker.js", import.meta.url).href);
    library = found;
  }
  if (!base) {
    const r = await fetch(STYLE);
    if (!r.ok) throw new Error("no style");
    base = await r.json();
  }
}

const inside = (x, y, rings) => {
  let is = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [a, b] = ring[i], [c, d] = ring[j];
      if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) is = !is;
    }
  }
  return is;
};

function treeImage(look, pine) {
  const c = document.createElement("canvas"), x = c.getContext("2d"), t = treeColours(look);
  c.width = 64; c.height = 84;
  x.fillStyle = "rgba(12,30,40,.2)";
  x.beginPath(); x.ellipse(32, 79, 19, 4.5, 0, 0, 7); x.fill();
  x.fillStyle = t.trunk;
  x.fillRect(28.5, 52, 7, 28);
  if (pine) {
    [[64, 25], [46, 20], [28, 14]].forEach(([y, r], i) => {
      x.fillStyle = t.pine[i % 2];
      x.beginPath(); x.moveTo(32, y - 28); x.lineTo(32 + r, y + 4); x.lineTo(32 - r, y + 4); x.fill();
      if (t.snow) { x.fillStyle = t.snow; x.beginPath(); x.moveTo(32, y - 28); x.lineTo(32 + r * 0.5, y - 12); x.lineTo(32 - r * 0.5, y - 12); x.fill(); }
    });
  } else if (look.season === "winter") {
    x.strokeStyle = t.crown[0]; x.lineCap = "round";
    for (const [a, b, d, w] of [[32, 56, 32, 5], [32, 40, 14, 3.5], [32, 40, 50, 3.5], [32, 48, 10, 3], [32, 48, 54, 3], [32, 30, 22, 3], [32, 30, 42, 3]]) {
      x.lineWidth = w; x.beginPath(); x.moveTo(a, b); x.lineTo(d, b - 24); x.stroke();
      if (t.snow) { x.strokeStyle = t.snow; x.lineWidth = 1.8; x.beginPath(); x.moveTo(a, b - 2.5); x.lineTo(d, b - 26.5); x.stroke(); x.strokeStyle = t.crown[0]; }
    }
  } else {
    x.fillStyle = t.crown[0];
    for (const [a, b, r] of [[32, 34, 22], [17, 44, 13], [47, 44, 13]]) { x.beginPath(); x.arc(a, b, r, 0, 7); x.fill(); }
    x.fillStyle = t.crown[1];
    for (const [a, b, r] of [[26, 26, 13], [14, 41, 7], [42, 38, 8]]) { x.beginPath(); x.arc(a, b, r, 0, 7); x.fill(); }
    if (t.snow) { x.fillStyle = t.snow; x.beginPath(); x.ellipse(30, 17, 14, 6, 0, 0, 7); x.fill(); }
  }
  return x.getImageData(0, 0, 64, 84);
}

// Low houses in warm colours, tall buildings greyer.
const HOUSES = layer => ({ ...layer, paint: { ...layer.paint, "fill-extrusion-opacity": 0.88,
  "fill-extrusion-color": ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 5], 3, "#ecd3b4", 9, "#e6c3a0", 20, "#e2d2bf", 60, "#c3cbd6"] } });

const line = coordinates => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } });
const none = { type: "FeatureCollection", features: [] };

/** failed is called when the 3D map can't go on; slow when this device can't keep up. */
export async function walkView(box, points, { dragged, open, failed, slow }, look) {
  await load();
  const { Map: GLMap, Marker, NavigationControl, LngLatBounds } = library;
  const el = document.createElement("div");
  el.className = "canvas";
  box.append(el);
  const weather = new Air(box), calm = matchMedia("(prefers-reduced-motion: reduce)");
  const coordinates = points.map(p => [p[1], p[0]]);
  const bounds = coordinates.reduce((b, c) => b.extend(c), new LngLatBounds(coordinates[0], coordinates[0]));
  let trees = none, walked = line([coordinates[0], coordinates[0]]), rest = line(coordinates);

  function style() {
    const colours = air(look), layers = paint(base.layers.filter(l => l["source-layer"] !== "poi").map(l => l.type === "fill-extrusion" ? HOUSES(l) : l), look);
    const solid = layers.findIndex(l => l.type === "fill-extrusion"), names = layers.findIndex(l => l.type === "symbol");
    const at = solid >= 0 ? solid : names >= 0 ? names : layers.length;
    const stroke = (id, source, color, width) => ({ id, type: "line", source, layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": color, "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 10, width[0], 16, width[1], 19, width[2]] } });
    layers.splice(at, 0,
      stroke("lb-edge", "lb-all", "#fff", [7, 13, 30]), stroke("lb-route", "lb-route", look.night > 0.5 ? "#4f86e0" : "#123a7c", [4, 8, 20]),
      stroke("lb-done", "lb-done", look.night > 0.5 ? "#f0505e" : "#c8202f", [4, 8, 20]),
      { id: "lb-trees", type: "symbol", source: "lb-trees", minzoom: 15, layout: {
        "icon-image": ["concat", "lb-tree", ["get", "kind"], `-${look.season}-${look.night}-${look.white}`],
        "icon-anchor": "bottom", "icon-allow-overlap": true, "icon-ignore-placement": true, "symbol-z-order": "viewport-y",
        "icon-size": ["interpolate", ["exponential", 2], ["zoom"], 15, ["*", 0.16, ["get", "size"]], 17, ["*", 0.55, ["get", "size"]], 19, ["*", 1.5, ["get", "size"]]] } });
    // Where houses hide the route, it still shines through.
    layers.splice(layers.findIndex(l => l.type === "fill-extrusion") + 1, 0, ...["lb-route"].map(id => {
      const l = layers.find(l => l.id === id);
      return { ...l, id: `${id}-hint`, minzoom: 14, paint: { ...l.paint, "line-opacity": 0.4 } };
    }));
    return { ...base, layers, light: { anchor: "map", color: look.golden && look.clouds < 0.8 ? "#ffd9b0" : "#fff", intensity: 0.12 + 0.18 * (1 - look.clouds) * (1 - look.night),
        position: [1.4, look.sun.direction, Math.max(20, Math.min(85, 90 - look.sun.height))] },
      sky: { "sky-color": "rgba(0,0,0,0)", "horizon-color": "rgba(0,0,0,0)", "fog-color": colours.low, "sky-horizon-blend": 0, "horizon-fog-blend": 1,
        "fog-ground-blend": look.fog ? 0.1 : look.falling ? 0.45 : 0.7, "atmosphere-blend": 0 },
      sources: { ...base.sources, "lb-all": { type: "geojson", data: line(coordinates) }, "lb-route": { type: "geojson", data: rest }, "lb-done": { type: "geojson", data: walked },
        "lb-trees": { type: "geojson", data: trees } } };
  }

  const map = new GLMap({ container: el, style: style(), bounds, fitBoundsOptions: { padding: 40 }, maxPitch: 78, maxZoom: 19.5,
    pixelRatio: Math.min(devicePixelRatio || 1, 2), attributionControl: { compact: true, customAttribution: WEATHER }, validateStyle: false });
  map.setMissingStyleImageResolver(id => {
    const tree = /^lb-tree(\d)-/.exec(id);
    if (tree && !map.hasImage(id)) map.addImage(id, treeImage(look, tree[1] === "1"));
  });
  map.addControl(new NavigationControl({ visualizePitch: true }), "top-left");
  setTimeout(() => el.querySelector(".maplibregl-compact-show .maplibregl-ctrl-attrib-button")?.click(), 6000);  // folds into the i
  map.on("webglcontextlost", () => failed());

  let ready = false, following = false, busy = false, at = null, from = 0, to = 0, started = 0, takes = 1000, turn = heading(points, 0);
  let spots = [], pins = [], mates = [], pinned = null, planted = null, frame = null, ghost = null, before = 0, drawn = 0, frames = 0, late = 0, stopped;
  const figure = document.createElement("div");
  figure.className = "person";
  figure.innerHTML = WALKER;
  const walker = new Marker({ element: figure, anchor: "bottom", offset: [0, 5] }).setLngLat(coordinates[0]).addTo(map);
  figure.style.zIndex = 3;
  const place = km => { const [lat, lon] = pointAt(points, km)[0]; return [lon, lat]; };

  weather.look = look;
  weather.view = () => {
    const h = el.clientHeight, reach = h / 2 / Math.tan(map.getVerticalFieldOfView() * rad / 2);
    return { horizon: (h + map.getPadding().top) / 2 - reach * Math.tan((90 - map.getPitch()) * rad), middle: el.clientWidth / 2, reach, bearing: map.getBearing() };
  };

  /** Pins of what is around you, smaller when further away. */
  function drawPins(force) {
    if (at === null) return;
    const close = following && map.getZoom() > 13.5, now = close ? Math.round(at * 25) : null;
    if (!force && now === pinned) return;
    pinned = now;
    const here = pointAt(points, at)[0], wanted = new globalThis.Map();
    if (close) for (const p of spots) {
      const far = Math.hypot(...offset(here, [p.lat, p.lon]));
      if (far < 1000) wanted.set(p.id, [p, far]);
    }
    pins = pins.filter(p => wanted.has(p.id) || p.marker.remove() === null);
    for (const [id, [p, far]] of wanted) {
      let one = pins.find(q => q.id === id);
      if (!one) {
        const hold = document.createElement("div");
        hold.append(pin(p, open));
        one = { id, hold, marker: new Marker({ element: hold, anchor: "bottom" }).setLngLat([p.lon, p.lat]).addTo(map) };
        pins.push(one);
      }
      one.hold.firstChild.style.transform = `scale(${Math.max(0.5, 1.15 - far / 900).toFixed(2)})`;
    }
  }

  /** Put trees in the woods and parks around you. The same tree always stands in the same place. */
  function plant() {
    if (!following || at === null || map.getZoom() < 15 || (planted !== null && Math.abs(at - planted) < 0.1)) return;
    const woods = base.layers.filter(l => ["landcover", "park", "landuse"].includes(l["source-layer"]) && l.type === "fill" && /wood|forest|park|grass/.test(l.id) && map.getLayer(l.id)).map(l => l.id);
    const areas = map.queryRenderedFeatures({ layers: woods });
    if (!areas.length) return;
    planted = at;
    const wet = map.queryRenderedFeatures({ layers: ["water"].filter(id => map.getLayer(id)) }).flatMap(f => f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.type === "MultiPolygon" ? f.geometry.coordinates : []);
    const here = pointAt(points, at)[0], north = 0.00021, east = north / Math.cos(here[0] * rad), reach = 26, found = new globalThis.Map();
    const near = [];
    for (let km = at - 0.6; km < at + 0.6; km += 0.008) near.push(pointAt(points, km)[0]);
    for (const area of areas) {
      const forest = /wood|forest/.test(area.layer.id) || ["wood", "forest"].includes(area.properties.class);
      if (area.properties.class === "farmland") continue;
      const shapes = area.geometry.type === "Polygon" ? [area.geometry.coordinates] : area.geometry.type === "MultiPolygon" ? area.geometry.coordinates : [];
      for (const rings of shapes) {
        const xs = rings[0].map(c => c[0]), ys = rings[0].map(c => c[1]);
        const row0 = Math.round(here[0] / north), column0 = Math.round(here[1] / 0.00034);
        for (let r = Math.max(row0 - reach, Math.floor(Math.min(...ys) / north)); r <= Math.min(row0 + reach, Math.max(...ys) / north); r++) {
          for (let c = Math.max(column0 - reach, Math.floor(Math.min(...xs) / 0.00034)); c <= Math.min(column0 + reach, Math.max(...xs) / 0.00034); c++) {
            const seed = Math.abs(Math.sin(r * 12.9898 + c * 78.233) * 43758.5453) % 1, key = `${r}:${c}`;
            if (found.has(key) || found.size > 1100 || seed > (forest ? 0.85 : 0.13)) continue;
            const lat = (r + seed * 3 % 0.8) * north, lon = (c + seed * 7 % 0.8) * 0.00034;
            if (!inside(lon, lat, rings) || wet.some(w => inside(lon, lat, w)) || near.some(p => Math.hypot(...offset(p, [lat, lon])) < 9)) continue;
            found.set(key, { type: "Feature", properties: { kind: seed * 10 % 1 < 0.35 ? "1" : "0", size: 0.75 + seed * 17 % 0.5 }, geometry: { type: "Point", coordinates: [lon, lat] } });
          }
        }
      }
    }
    trees = { type: "FeatureCollection", features: [...found.values()] };
    map.getSource("lb-trees")?.setData(trees);
  }

  function draw(settle) {
    const [here, i] = pointAt(points, at), spot = [here[1], here[0]];
    walker.setLngLat(spot);
    if (settle || Math.abs(at - drawn) > (points.length > 4000 ? 0.006 : 0.002)) {
      drawn = at;
      walked = line([...coordinates.slice(0, i + 1), spot]);
      rest = line([spot, ...coordinates.slice(i + 1), coordinates.at(-1)]);
      if (ready) {
        map.getSource("lb-done")?.setData(walked);
        map.getSource("lb-route")?.setData(rest);
      }
    }
    if (following && !busy) map.jumpTo({ center: spot, bearing: turn });
    drawPins();
  }

  function animate(now) {
    frame = null;
    const passed = now - before;
    if (passed < 30) { frame = requestAnimationFrame(animate); return; }
    before = now;
    if (following && passed < 2000 && frames >= 0) {
      frames++;
      if (passed > 160) late++;
      if (frames > 60) { if (late > 40) slow(); frames = -1; }
    }
    const t = Math.min(1, (now - started) / takes);
    at = from + (to - from) * t;
    const wish = heading(points, at), rest = ((wish - turn + 540) % 360) - 180;
    turn = (turn + rest * Math.min(1, passed / 700) + 360) % 360;
    draw(t === 1);
    if (t < 1 || (following && Math.abs(rest) > 0.4)) frame = requestAnimationFrame(animate);
  }

  // Let people zoom and tilt with their fingers while walking: the camera waits for them.
  for (const what of ["zoom", "rotate", "pitch"]) {
    map.on(`${what}start`, e => { if (e.originalEvent) busy = true; });
    map.on(`${what}end`, () => { busy = false; });
  }
  map.on("dragstart", () => { busy = false; following = false; drawPins(true); dragged(); });
  map.on("idle", plant);
  const camera = () => {
    if (following) {
      map.setPadding({ top: el.clientHeight * 0.4, bottom: 0, left: 0, right: 0 });
      map.jumpTo({ center: place(at ?? 0), zoom: 17.3, pitch: 70, bearing: turn });
    } else {
      map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
      map.fitBounds(bounds, { padding: 40, pitch: 0, bearing: 0, animate: false });
    }
  };
  const watch = new ResizeObserver(() => {
    map.resize();
    if (!following) return camera();
    map.setPadding({ top: el.clientHeight * 0.4, bottom: 0, left: 0, right: 0 });
    map.jumpTo({ center: place(at ?? 0) });
  });
  await new Promise((done, stop) => {
    const wait = setTimeout(() => stop(new Error("too slow")), 20000);
    map.once("load", () => { clearTimeout(wait); done(); });
  }).catch(e => { weather.remove(); map.remove(); el.remove(); throw e; });
  ready = true;
  watch.observe(el);

  return {
    kind: "3d",
    show(km) {
      const now = performance.now();
      if (at === null || calm.matches || Math.abs(km - to) > 0.2) {
        const moved = at === null || Math.abs(km - at) > 1e-6;
        at = from = to = km;
        turn = heading(points, km);
        if (moved) draw(true);
        return;
      }
      if (Math.abs(km - to) < 1e-7) return;
      const gap = now - started;  // as long as the last step took, so the walk stays smooth
      takes = gap < 9000 ? Math.max(900, gap * 1.05) : 1000;
      from = at; to = km; started = now;
      figure.classList.add("walking");
      clearTimeout(stopped);
      stopped = setTimeout(() => figure.classList.remove("walking"), takes + 1500);
      if (!frame) { before = now; frame = requestAnimationFrame(animate); }
    },
    follow(on) { following = on; busy = false; planted = null; figure.classList.toggle("far", !on); camera(); drawPins(true); },
    mates(list) {
      mates.forEach(m => m.remove());
      mates = labels(list).map(([m, inner]) => {
        const hold = document.createElement("div");
        hold.className = "mate";
        hold.style.zIndex = 2;
        hold.append(inner);
        return new Marker({ element: hold }).setLngLat(place(m.at_km)).addTo(map);
      });
    },
    ghost(km) {  // null takes it away
      cancelAnimationFrame(ghost?.frame);
      if (km === null) { ghost?.marker.remove(); ghost = null; return; }
      if (!ghost) {
        const el = document.createElement("div");
        el.className = "person ghost walking";
        el.innerHTML = WALKER;
        el.style.zIndex = 1;
        ghost = { at: km, marker: new Marker({ element: el, anchor: "bottom", offset: [0, 5] }).setLngLat(place(km)).addTo(map) };
      }
      const from = Math.abs(km - ghost.at) > 0.2 || calm.matches ? km : ghost.at, since = performance.now(), g = ghost;
      g.marker.getElement().classList.toggle("walking", Math.abs(km - from) > 1e-6);
      g.marker.getElement().classList.toggle("far", !following);
      const glide = now => {
        const t = Math.min(1, Math.max(0, now - since) / 1000);
        g.marker.setLngLat(place(g.at = from + (km - from) * t));
        if (t < 1) g.frame = requestAnimationFrame(glide);
      };
      glide(since);
    },
    places(list) { spots = list; drawPins(true); },
    look(next) {
      weather.look = next;
      const key = l => JSON.stringify([l.season, l.night, l.golden, l.white, l.fog, l.falling, Math.round(l.clouds * 4)]);
      const same = key(next) === key(look);
      look = next;
      if (!same) map.setStyle(style(), { diff: true });
    },
    remove() {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(ghost?.frame);
      clearTimeout(stopped);
      watch.disconnect();
      weather.remove();
      map.remove();
      el.remove();
    },
  };
}
