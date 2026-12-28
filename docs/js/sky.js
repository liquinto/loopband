// The light, the season and the weather at a place, and how they look on the map.

const rad = Math.PI / 180;
const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const css = c => `rgb(${c.slice(0, 3).map(v => Math.round(clamp(v, 0, 255))).join(",")})`;

/** Height of the sun above the horizon and its compass direction, in degrees. */
export function sun(date, lat, lon) {
  const d = date / 864e5 - 10957.5;  // days since 1 January 2000, noon
  const g = (357.529 + 0.98560028 * d) * rad, q = 280.459 + 0.98564736 * d;
  const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, e = 23.439 * rad;
  const declination = Math.asin(Math.sin(e) * Math.sin(l)), ascension = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const hour = (280.46062 + 360.98564737 * d + lon) * rad - ascension;
  const height = Math.asin(Math.sin(lat * rad) * Math.sin(declination) + Math.cos(lat * rad) * Math.cos(declination) * Math.cos(hour));
  const direction = Math.atan2(-Math.sin(hour), Math.tan(declination) * Math.cos(lat * rad) - Math.sin(lat * rad) * Math.cos(hour));
  return { height: height / rad, direction: (direction / rad + 360) % 360 };
}

export function season(date, lat) {
  if (Math.abs(lat) < 23.5) return "summer";
  const month = (date.getUTCMonth() + (lat < 0 ? 6 : 0)) % 12;
  return ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "autumn", "autumn", "autumn", "winter"][month];
}

/** Everything the maps need to know about how it looks outside. weather may be null. */
export function scene(weather, [lat, lon], date = new Date()) {
  const w = weather ?? {}, code = w.code ?? 1, s = sun(date, lat, lon);
  const falling = [71, 73, 75, 77, 85, 86].includes(code) ? "snow" : code >= 51 ? "rain" : null;
  const strength = [51, 56, 61, 66, 71, 77, 80, 85].includes(code) ? 0.4 : [65, 67, 75, 82, 86, 95, 96, 99].includes(code) ? 1 : 0.7;
  return {
    sun: s, lat, lon, season: season(date, lat),
    night: Math.round(clamp((3 - s.height) / 11) * 5) / 5,        // 0 by day, 1 in the dark, in steps
    golden: Math.round(clamp(1 - Math.abs(s.height - 2) / 7) * 4) / 4,
    clouds: clamp(w.clouds !== null && w.clouds !== undefined ? w.clouds / 100 : [0.05, 0.2, 0.5, 1][code] ?? 1),
    fog: code === 45 || code === 48, falling, strength: falling ? strength : 0,
    white: (w.snow_m ?? 0) >= 0.01 || falling === "snow", wind: w.wind_kmh ?? 0, windFrom: w.wind_from ?? 0,
  };
}

/** "It's 16:42 there and getting dark." */
export function clockText(weather, place, date = new Date()) {
  if (typeof weather?.utc_offset !== "number") return "";
  const there = new Date(date.getTime() + weather.utc_offset * 1000), height = sun(date, ...place).height;
  const later = sun(new Date(date.getTime() + 6e5), ...place).height > height;
  const light = height < -8 ? "dark" : height < 1 ? (later ? "getting light" : "getting dark") : height < 7 ? (later ? "early light" : "low sun") : "light";
  return `It's ${there.toISOString().slice(11, 16)} there, ${light}.`;
}

// ---------- colours of the 3D map ----------

const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
const parsed = new Map();
function parse(colour) {
  if (!parsed.has(colour)) {
    let c = null;
    if (/^(#|rgb|hsl)/i.test(colour) || (/^[a-z]+$/i.test(colour) && CSS.supports("color", colour) && !/^(inherit|initial|unset|revert|currentcolor|transparent)$/i.test(colour))) {
      probe.clearRect(0, 0, 1, 1);
      probe.fillStyle = "#000";
      probe.fillStyle = colour;
      const hex = probe.fillStyle;
      const m = hex.startsWith("#") ? [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) : hex.match(/[\d.]+/g).map(Number);
      c = m.length > 3 ? m : [...m.slice(0, 3), 1];
    }
    parsed.set(colour, c);
  }
  return parsed.get(colour);
}

const GREENS = {
  spring: [160, 212, 104], summer: [142, 196, 98], autumn: [214, 164, 82], winter: [172, 186, 138],
};

function tint(c, layer, look) {
  let rgb = c.slice(0, 3);
  const source = layer["source-layer"], text = layer.type === "symbol", building = source === "building";
  const land = layer.type === "background" || ["landcover", "landuse", "park"].includes(source);
  const green = land && rgb[1] > rgb[0] + 4 && rgb[1] > rgb[2] + 4;
  const wood = green && /wood|forest/.test(layer.id);
  if (green && GREENS[look.season]) rgb = mix(rgb, GREENS[look.season], wood ? 0.75 : 0.5);
  if (look.white && !text) {
    if (land) rgb = mix(rgb, [246, 249, 253], wood ? 0.6 : 0.85);
    else if (building) rgb = mix(rgb, [250, 252, 255], 0.55);
    else if (source === "transportation") rgb = mix(rgb, [226, 231, 238], 0.5);
  }
  if (look.golden && !text && look.clouds < 0.8) rgb = mix(rgb, [255, 176, 104], look.golden * 0.16);
  if (look.night) {
    const bright = (rgb[0] + rgb[1] + rgb[2]) / 765;
    const dark = text ? (bright < 0.65 ? [214, 224, 244] : [16, 24, 46])
      : building ? mix([66, 74, 112], [232, 178, 104], 0.14)
      : source === "transportation" ? [70 + bright * 34, 78 + bright * 32, 108 + bright * 28]
      : ["water", "waterway"].includes(source) ? [14, 34, 74]
      : [16 + rgb[0] * 0.17, 24 + rgb[1] * 0.19, 44 + rgb[2] * 0.2];
    rgb = mix(rgb, dark, look.night);
  }
  return `rgba(${rgb.map(v => Math.round(clamp(v, 0, 255))).join(",")},${c[3]})`;
}

const recolour = (value, layer, look) => typeof value === "string" ? (c => c ? tint(c, layer, look) : value)(parse(value))
  : Array.isArray(value) ? value.map((v, i) => i === 0 && typeof v === "string" ? v : recolour(v, layer, look))
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, recolour(v, layer, look)])) : value;

/** The map style with the colours of this moment. */
export function paint(layers, look) {
  return layers.map(layer => ({
    ...layer,
    paint: Object.fromEntries(Object.entries(layer.paint ?? {}).map(([k, v]) => [k, k.endsWith("color") ? recolour(v, layer, look) : v])),
  }));
}

/** Colours of the air: high up, at the horizon, and the haze over the land far away. */
export function air(look) {
  const grey = look.clouds > 0.7 || look.falling ? 1 : look.clouds * 0.4;
  let top = mix([92, 160, 226], [158, 172, 188], grey), low = mix([206, 228, 246], [204, 212, 220], grey);
  if (look.golden) { low = mix(low, [255, 186, 122], look.golden * (1 - grey * 0.7)); top = mix(top, [128, 142, 196], look.golden * 0.5); }
  top = mix(top, [10, 16, 40], look.night);
  low = mix(low, [40, 50, 86], look.night);
  if (look.fog) { top = mix(top, mix([222, 226, 230], [52, 58, 74], look.night), 0.85); low = mix(low, mix([226, 230, 233], [58, 64, 80], look.night), 0.9); }
  return { top: css(top), low: css(low) };
}

export const treeColours = look => {
  const crown = { spring: ["#7fb24a", "#a5cc66"], summer: ["#4c8a3f", "#69a552"], autumn: ["#c4722c", "#dda23a"], winter: ["#7c7260", "#978c78"] }[look.season];
  const pine = ["#2f6146", "#437a59"], night = c => css(mix(parse(c), [20, 30, 50], look.night * 0.7));
  return { crown: crown.map(night), pine: pine.map(night), trunk: night("#6b4d35"), snow: look.white ? night("#f4f8fc") : null };
};

// ---------- what moves in the air ----------

const random = n => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
const still = matchMedia("(prefers-reduced-motion: reduce)");

/** Clouds, stars and sun above the horizon, and rain or snow over everything. */
export class Air {
  constructor(el) {
    const layer = name => {
      const canvas = document.createElement("canvas");
      canvas.className = name;
      canvas.setAttribute("aria-hidden", "true");
      return canvas;
    };
    this.back = layer("air behind");  // the 3D map is see-through above the horizon
    this.canvas = layer("air");
    el.prepend(this.back);
    el.append(this.canvas);
    this.el = el;
    this.bits = Array.from({ length: 260 }, (_, i) => ({ x: random(i), y: random(i + 500), z: 0.45 + random(i + 900) * 0.55 }));
    this.view = () => null;   // gives { horizon, middle, reach, bearing } when the horizon can be in sight
    this.timer = setInterval(() => this.frame(), 40);
    this.last = 0;
  }
  remove() { clearInterval(this.timer); this.canvas.remove(); this.back.remove(); }
  frame() {
    const now = performance.now(), rain = this.look?.falling && !still.matches;
    if (!this.look || document.hidden || (now - this.last < (rain ? 38 : still.matches ? 900 : 120))) return;
    this.step = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.draw(now / 1000);
  }
  draw(t) {
    const { look, el } = this, w = el.clientWidth, h = el.clientHeight, scale = Math.min(devicePixelRatio || 1, 1.5), view = this.view();
    const clean = canvas => {
      if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
      }
      const ctx = canvas.getContext("2d");
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, w, h);
      return ctx;
    };
    if (view && view.horizon > 0) this.sky(clean(this.back), w, view, still.matches ? 0 : t);
    if (!look.fog && !look.falling) { if (this.wet) clean(this.canvas); this.wet = false; return; }
    this.wet = true;
    const ctx = clean(this.canvas);
    if (look.fog) {
      const mist = ctx.createLinearGradient(0, 0, 0, h), c = look.night > 0.5 ? "70,78,96" : "228,232,235";
      mist.addColorStop(0, `rgba(${c},.85)`);
      mist.addColorStop(1, `rgba(${c},.25)`);
      ctx.fillStyle = mist;
      ctx.fillRect(0, 0, w, h);
    }
    if (look.falling) this.fall(ctx, w, h, view);
  }
  sky(ctx, w, { horizon, middle, reach, bearing }, t) {
    const { look } = this;
    /** Where something in the sky is on the screen, or null when it is behind you. */
    const place = (direction, height) => {
      const turn = ((direction - bearing + 540) % 360) - 180;
      return Math.abs(turn) > 75 ? null : [middle + Math.tan(turn * rad) * reach, horizon - Math.tan(height * rad) * reach / Math.cos(turn * rad)];
    };
    const colours = air(look), dome = ctx.createLinearGradient(0, 0, 0, horizon);
    dome.addColorStop(0, colours.top);
    dome.addColorStop(1, colours.low);
    ctx.fillStyle = dome;
    ctx.fillRect(0, 0, w, horizon + 12);
    if (look.night > 0.5 && look.clouds < 0.85 && !look.fog) {
      ctx.fillStyle = "#fff";
      for (let i = 0; i < 260; i++) {
        const p = place(random(i + 40) * 360, 0.6 + random(i + 80) * 24);
        if (!p) continue;
        ctx.globalAlpha = (look.night - 0.4) * (0.35 + random(i) * 0.65) * (1 - look.clouds);
        ctx.fillRect(p[0], p[1], 1.6, 1.6);
      }
      ctx.globalAlpha = 1;
    }
    const s = look.sun.height > -1 && look.clouds < 0.9 && !look.falling && !look.fog ? place(look.sun.direction, look.sun.height) : null;
    if (s) {
      const glow = ctx.createRadialGradient(...s, 4, ...s, 90);
      glow.addColorStop(0, "rgba(255,244,206,1)");
      glow.addColorStop(0.16, "rgba(255,232,168,.75)");
      glow.addColorStop(1, "rgba(255,220,150,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, horizon + 12);
    }
    const base = mix(mix([255, 255, 255], [196, 204, 214], look.clouds > 0.7 ? 0.8 : 0), [34, 42, 66], look.night * 0.92);
    const count = Math.round(look.clouds * 44);
    for (let i = 0; i < count; i++) {
      const p = place(random(i + 7) * 360 + t * (0.03 + look.wind * 0.004), 1.2 + random(i + 21) * 8);
      if (!p) continue;
      const size = 26 + random(i + 33) * 44;
      ctx.globalAlpha = 0.72;
      for (let j = 0; j < 5; j++) {
        const x = p[0] + (j - 2) * size * 0.6, y = p[1] - (j % 2 ? size * 0.18 : 0), r = size * (0.42 + random(i * 5 + j) * 0.3);
        const puff = ctx.createRadialGradient(x, y - r * 0.2, r * 0.1, x, y, r);
        puff.addColorStop(0, css(base));
        puff.addColorStop(0.55, css(base).replace("rgb", "rgba").replace(")", ",.7)"));
        puff.addColorStop(1, css(base).replace("rgb", "rgba").replace(")", ",0)"));
        ctx.fillStyle = puff;
        ctx.beginPath();
        ctx.ellipse(x, y, r, r * 0.62, 0, 0, 7);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
  fall(ctx, w, h, view) {
    const { look, bits } = this, snow = look.falling === "snow", n = Math.round(bits.length * look.strength * Math.min(1, w / 500));
    // The wind blows to the side as seen by you: up on the screen is the way you look.
    const side = -Math.sin((look.windFrom - (view?.bearing ?? 0)) * rad) * Math.min(look.wind, 45) / 45, step = still.matches ? 0 : this.step;
    ctx.fillStyle = snow ? "#fff" : "";
    ctx.strokeStyle = look.night > 0.5 ? "rgba(190,206,236,.5)" : "rgba(84,110,146,.5)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (const b of bits.slice(0, n)) {
      b.y += step * b.z * (snow ? 0.16 : 1.7);
      b.x += step * b.z * side * (snow ? 0.25 : 0.7) + (snow ? Math.sin(b.y * 14 + b.z * 40) * 0.0009 : 0);
      if (b.y > 1) { b.y -= 1.05; b.x = Math.random(); }
      b.x = (b.x + 1) % 1;
      const x = b.x * w, y = b.y * h;
      if (snow) { ctx.moveTo(x + b.z * 2.6, y); ctx.arc(x, y, b.z * 2.6, 0, 7); }
      else { ctx.moveTo(x, y); ctx.lineTo(x - side * 9 * b.z, y - 17 * b.z); }
    }
    if (!snow) return ctx.stroke();
    ctx.globalAlpha = 0.9;
    ctx.shadowColor = "rgba(40,60,90,.35)";
    ctx.shadowBlur = 2;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }
}
