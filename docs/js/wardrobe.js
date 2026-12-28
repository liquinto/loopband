// What your walker can wear, how you earn it, and how it is drawn. Seen from behind,
// because the map turns in the direction you walk. Nothing is stored but your choice.

export const SLOTS = [["hat", "Hats"], ["top", "Tops"], ["pack", "On your back"], ["legs", "Trousers and shoes"], ["friend", "Walking along"]];
export const PLAIN = { body: "man", hat: "none", top: "red", pack: "yellow", legs: "navy", friend: "none" };

const SKIN = "#e8b48f", HAIR = "#4a3324";
const rect = (x, y, w, h, fill, more = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" ${more}/>`;
const path = (d, fill, more = "") => `<path d="${d}" fill="${fill}" ${more}/>`;
const line = (d, stroke, width, more = "") => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;
const dot = (x, y, r, fill, more = "") => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" ${more}/>`;
const oval = (x, y, rx, ry, fill, more = "") => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" ${more}/>`;
const DOME = "M11.8 9a8.2 8.2 0 0 1 16.4 0z";

// key: [name, what is measured, target, drawing]. Without a measure it is yours from the start.
// A hat can have a second drawing for the front, where it must not hide the face.
// Measures: in:XX is km walked in a country, on:key km on a ready-made route, done:key completing it, km all you walked.

const HATS = {
  none: ["No hat", null, 0, ""],
  cap: ["Red cap", null, 0, path(DOME, "#c8202f") + path("M12 8.6h16v2.4H12z", "#a31624") + dot(20, 1.2, 1.2, "#a31624")],
  beret: ["Beret", "in:FR", 3, oval(20.5, 4.2, 10.5, 4.6, "#22304f") + line("M20.5-.4v-2", "#22304f", 1.6)],
  helmet: ["Legionary's helmet", "done:rome", 1, path("M11.5 11V8a8.5 8.5 0 0 1 17 0v3l2 5H9.5z", "#d9a227") + path("M11 11h18", "none", 'stroke="#a97a12" stroke-width="1.5"') + path("M17.8-7h4.4v13h-4.4z", "#c8202f", 'stroke="#8f1220" stroke-width=".8"')],
  laurel: ["Laurel wreath", "done:marathon", 1, line("M12 7.5q8 4.5 16 0", "#3f8f3a", 2.2) + [12, 15, 18, 22, 25, 28].map((x, i) => oval(x, 6 + (i > 0 && i < 5) * 1.6, 1.5, 2.7, i % 2 ? "#5fb552" : "#3f8f3a", `transform="rotate(${(x - 20) * 5} ${x} 7)"`)).join("")],
  bearskin: ["Royal guard's bearskin", "done:london", 1, path("M11 12V0q0-11 9-11t9 11v12q-9 3-18 0z", "#1b1b22") + line("M14-3q2-4 5-4", "#474754", 1.3)],
  sombrero: ["Sombrero", "in:MX", 5, oval(20, 6.5, 17, 4.2, "#e8b04a") + oval(20, 6, 17, 3.6, "none", 'stroke="#c8202f" stroke-width="1.3"') + path("M13 6q1-13 7-13t7 13q-7 2.5-14 0z", "#f2c566") + line("M13.4 3.5q6.6 2.2 13.2 0", "#1c8a5a", 1.8)],
  cowboy: ["Cowboy hat", "on:route-66", 50, path("M3 5q5 6 17 6t17-6q-3 1-8 1H11Q6 6 3 5z", "#8a5a33") + path("M12.5 7q0-12 4-12 2 0 3.5 2 1.5-2 3.5-2 4 0 4 12-7.5 2.5-15 0z", "#a36d40") + line("M12.8 5q7.2 2.4 14.4 0", "#4a2d17", 1.7)],
  ranger: ["Ranger's hat", "done:grand-canyon", 1, oval(20, 7, 14, 3.2, "#8c7a4d") + path("M13.5 6.5 15-3l5 2.5L25-3l1.5 9.5q-6.5 2-13 0z", "#a69260") + line("M13.7 5q6.3 1.8 12.6 0", "#5b4a26", 1.6)],
  chullo: ["Andean chullo", "in:PE", 10, path("M11.5 13V7a8.5 8.5 0 0 1 17 0v6l-2 4-2-4h-9l-2 4z", "#d3372f") + line("M12 9l2-2.5 2 2.5 2-2.5 2 2.5 2-2.5 2 2.5 2-2.5 2 2.5", "#ffd23f", 1.2) + line("M13 4h14", "#2aa198", 1.5) + dot(20, -3, 2.3, "#ffd23f") + line("M13.5 17v4M26.5 17v4", "#ffd23f", 1.3)],
  trapper: ["Trapper's hat", "on:alaska-chile", 25, path("M10.5 6a9.5 8.5 0 0 1 19 0v11h-4.5v-5h-10v5h-4.5z", "#7a4a2b") + rect(10, 4.5, 20, 5.5, "#c9a27a", 'rx="2.7"')],
  bobble: ["Bobble hat", "in:IS", 5, path("M11.5 10V8a8.5 8.5 0 0 1 17 0v2z", "#2563b8") + rect(11, 8, 18, 3.8, "#fff", 'rx="1.9"') + line("M13.5 4.5h13", "#fff", 1.5, 'stroke-dasharray="1.5 2.6"') + dot(20, -2.5, 3.2, "#fff")],
  conical: ["Palm-leaf hat", "in:VN", 10, path("M20-7 36 8.5Q20 13 4 8.5z", "#ecd9a0") + line("M12 1.5q8 2 16 0M8 5.5q12 3 24 0", "#c9ad63", 1)],
  turban: ["Desert turban", "in:MA", 10, oval(20, 5, 10, 6.5, "#2f62b5") + line("M11 6.5q8-7 17-4M12 9q8-6 17-3M13 1q6-4 12-1", "#5b8ddb", 1.5) + path("M25 9q4 5 2.5 12l-3.5-1q1-6-2-9z", "#2f62b5")],
  pharaoh: ["Pharaoh's headdress", "done:cairo", 1, path("M11.5 6a8.5 8.5 0 0 1 17 0l4 15H7.5z", "#f0b722") + line("M9.6 13.5h20.8M8.7 17h22.6M10.7 10h18.6M11.6 6.5h16.8", "#1f4fa3", 1.7),
    path("M11.5 9a8.5 8.5 0 0 1 17 0l4.5 18h-6l-.5-14.5h-13L13 27H7z", "#f0b722") + line("M9.9 16h3M9.2 19.5h3.6M8.4 23h4.4M27.1 16h3M27.2 19.5h3.6M27.2 23h4.4M12 9.6h16M13.4 5h13.2", "#1f4fa3", 1.6) + dot(20, 9, 1.5, "#d3202f")],
  headband: ["Runner's headband", "done:tokyo", 1, rect(12, 6.5, 16, 3, "#fff") + dot(20, 8, 1.2, "#d3202f") + path("M25 8.5l6.5 3-1.5 2-6-3.5z", "#fff") + path("M25 8.5l4.5 6.5-2 1-4-6z", "#e4e9f2")],
  bush: ["Bush hat", "in:AU", 20, path("M5 8q7-3.5 15-3.5T35 8q-4 3-15 3T5 8z", "#7b5b37") + path("M13 7q0-10 7-10t7 10q-7 2-14 0z", "#97744a") + line("M13.2 5q6.8 2 13.6 0", "#3c2a16", 1.7) + line("M8 9v4M14 10.5v4M26 10.5v4M32 9v4", "#ddd", .6) + [[8, 13.5], [14, 15], [26, 15], [32, 13.5]].map(([x, y]) => rect(x - 1, y, 2, 2.2, "#e2b77d")).join("")],
  crown: ["Crown", "km", 1000, path("M11.5 8.5 10-2l5 4 5-7 5 7 5-4-1.5 10.5q-8.5 2.5-17 0z", "#ffcb2e", 'stroke="#c98f00" stroke-width="1"') + dot(20, 4.5, 1.6, "#d3202f") + dot(14.5, 5, 1.2, "#2563b8") + dot(25.5, 5, 1.2, "#2563b8")],
};

// A top has a colour for the body, one for the sleeves, and what is drawn over the body.
const top = (body, sleeve, more = "") => ({ body, sleeve, more });
const TOPS = {
  red: ["Red jacket", null, 0, top("#c8202f", "#a31624")],
  blue: ["Blue jacket", null, 0, top("#2563b8", "#1b4a8c")],
  orange: ["Orange shirt", "in:NL", 3, top("#ff7a1a", "#e56200", line("M10.5 41h19", "#fff", 1.2))],
  azure: ["Azure shirt", "in:IT", 3, top("#1b7fe0", "#1b7fe0", rect(10, 40, 6.7, 2.5, "#129150") + rect(16.7, 40, 6.6, 2.5, "#fff") + rect(23.3, 40, 6.7, 2.5, "#d3202f"))],
  raincoat: ["Yellow raincoat", "in:GB", 10, top("#ffd21f", "#f0bd00", path("M13 19q7-5 14 0l-1.5 4h-11z", "#f0bd00") + line("M10.5 43h19", "#fff", 1.3))],
  nordic: ["Nordic sweater", "in:NO", 10, top("#1d3b72", "#1d3b72", line("M10.5 24l2.4-2.5L15.3 24l2.4-2.5L20 24l2.4-2.5L24.7 24l2.4-2.5 2.4 2.5", "#fff", 1.3) + line("M11 27.5h18M11 41h18", "#fff", 1.3, 'stroke-dasharray=".1 2.5"') + line("M10.5 20h19", "#d3202f", 1.6))],
  varsity: ["Varsity jacket", "in:US", 10, top("#1b2f66", "#f3ead3", path("M20 25l1.9 4 4.3.5-3.2 3 .9 4.3-3.9-2.1-3.9 2.1.9-4.3-3.2-3 4.3-.5z", "#ffcb2e") + rect(10.5, 42, 19, 2.6, "#ffcb2e", 'rx="1.2"'))],
  lumberjack: ["Lumberjack shirt", "in:CA", 10, top("#c62a2a", "#8f1b1b", line("M14 19.5v25M20 19.5v25M26 19.5v25M10.5 25h19M10.5 32h19M10.5 39h19", "#26150f", 2, 'opacity=".6"'))],
  poncho: ["Woven poncho", "done:inca", 1, top("#d3372f", "#d3372f", path("M12 19h16l7 18q-15 5-30 0z", "#d3372f") + line("M9.5 26q10.5 3 21 0", "#ffd23f", 2) + line("M8 30q12 3.5 24 0", "#2aa198", 2) + line("M6.5 34q13.5 4 27 0", "#f08a24", 2))],
  samba: ["Samba shirt", "done:rio", 1, top("#ffdc2b", "#12a150", path("M20 25l7 6-7 6-7-6z", "#12a150") + dot(20, 31, 3, "#2250b0"))],
  happi: ["Happi coat", "in:JP", 10, top("#24408e", "#24408e", dot(20, 30, 5.5, "#fff") + dot(20, 30, 3.3, "#d3202f") + line("M10.5 41.5l2.4-2 2.4 2 2.4-2 2.3 2 2.4-2 2.4 2 2.4-2 2.3 2", "#fff", 1.3))],
  marigold: ["Marigold jacket", "in:IN", 10, top("#e8388a", "#c71f70", [[12, 22], [13.5, 26], [16, 29], [20, 30.5], [24, 29], [26.5, 26], [28, 22]].map(([x, y], i) => dot(x, y, 2.3, i % 2 ? "#ffb21f" : "#ff8a1f")).join(""))],
  safari: ["Safari vest", "in:KE", 10, top("#b89b62", "#e9dcc0", rect(12.5, 33, 6, 6, "#9c8049", 'rx="1"') + rect(21.5, 33, 6, 6, "#9c8049", 'rx="1"') + line("M20 20v24", "#9c8049", 1))],
  surf: ["Surf shirt", "done:sydney", 1, top("#12b5b0", "#0c8f97", path("M10.5 36q3-4 6 0t6 0 7-1v5q0 4.5-6 4.5h-7q-6 0-6-4.5z", "#fff", 'opacity=".9"') + dot(25, 25, 2.6, "#ffcb2e"))],
  gold: ["Golden jacket", "done:alaska-chile", 1, top("#ffcb2e", "#e0a400", line("M13 23l4 18M20 21l3 20", "#fff3c0", 1.6))],
};

const PACKS = {
  yellow: ["Yellow backpack", null, 0, rect(13, 22, 14, 17, "#f2a900", 'rx="4"') + line("M13 30h14", "#b87f00", 1.6)],
  none: ["Nothing", null, 0, ""],
  shell: ["Pilgrim's pack", "on:camino", 25, rect(12.5, 21, 15, 19, "#7a5a3a", 'rx="4"') + path("M20 36l-6-6.5q1-5 6-5t6 5z", "#fff6e2", 'stroke="#d9b98a" stroke-width=".8"') + line("M20 35v-9M19 34l-3.5-6M21 34l3.5-6", "#d9b98a", .8)],
  cheese: ["Wheel of cheese", "on:netherlands", 15, dot(20, 31, 9, "#ffc52e", 'stroke="#d99a00" stroke-width="1.5"') + [[17, 28, 1.7], [23, 32, 2], [18, 35, 1.2], [23, 26.5, 1.1]].map(([x, y, r]) => dot(x, y, r, "#e0a400")).join("")],
  basket: ["Bamboo basket", "in:CN", 10, path("M12 23h16l-2 17H14z", "#c89850") + line("M12.5 27h15M13 31h14M13.5 35h13M16 23l1 17M20 23v17M24 23l-1 17", "#8f6528", 1) + oval(20, 23, 8, 2, "#5fb552")],
  guitar: ["Guitar", "done:havana", 1, `<g transform="rotate(24 20 30)">${rect(18.6, 6, 2.8, 20, "#5b3517")}${rect(17.8, 3, 4.4, 4.5, "#3b210d", 'rx="1"')}${path("M20 23q5 0 5 4 0 2-1.2 3.5Q27 32.5 27 36q0 6-7 6t-7-6q0-3.5 3.2-5.5Q15 29 15 27q0-4 5-4z", "#d9822b", 'stroke="#8f4f12" stroke-width="1"')}${dot(20, 32, 2.2, "#3b210d")}</g>`],
  camera: ["Film camera", "done:hollywood", 1, rect(12, 27, 16, 12, "#2a2f3a", 'rx="2"') + dot(16, 24, 4.2, "#444c5c") + dot(24.5, 23.5, 5, "#444c5c") + dot(16, 24, 1.3, "#c9d3de") + dot(24.5, 23.5, 1.5, "#c9d3de") + dot(25, 33, 1.5, "#ff4040")],
  lantern: ["Paper lantern", "done:hong-kong", 1, line("M20 17v5", "#3b210d", 1.3) + oval(20, 30.5, 9, 8.5, "#e02b2b") + line("M15 23.5q-3 7 0 14M20 22v17M25 23.5q3 7 0 14", "#ff8a5c", 1) + rect(16, 21.5, 8, 2.2, "#ffcb2e") + rect(16, 37.5, 8, 2.2, "#ffcb2e") + line("M20 40v5", "#ffcb2e", 1.5)],
  surfboard: ["Surfboard", "in:AU", 50, `<g transform="rotate(14 20 28)">${oval(20, 27, 6, 25, "#fff", 'stroke="#12b5b0" stroke-width="1.5"')}${line("M20 3v48", "#ff6b4a", 2)}</g>`],
  jet: ["Jetpack", "done:las-vegas", 1, rect(12, 21, 7, 16, "#c9d3de", 'rx="3.5"') + rect(21, 21, 7, 16, "#c9d3de", 'rx="3.5"') + rect(12, 27, 16, 3, "#d3202f") + path("M13 37h5l-2.5 9zM22 37h5l-2.5 9z", "#ff9a1f") + path("M14.3 37h2.4l-1.2 5zM23.3 37h2.4l-1.2 5z", "#ffe45c")],
  oxygen: ["Expedition pack", "on:everest", 10, rect(12, 20, 16, 20, "#e8562a", 'rx="4"') + rect(11, 16.5, 18, 5, "#2aa198", 'rx="2.5"') + rect(26.5, 24, 4.5, 14, "#ffcb2e", 'rx="2.2"') + line("M12 30h16", "#9c3312", 1.5)],
};

// Legs have a colour and shoes; over is drawn on top of both legs.
const legs = (colour, shoe, over = "", bare = false) => ({ colour, shoe, over, bare });
const LEGS = {
  navy: ["Navy trousers", null, 0, legs("#1d2b45", "#fff")],
  shorts: ["Shorts", null, 0, legs("#e8b48f", "#d3202f", rect(12.5, 41, 15, 12, "#4b5d7a", 'rx="2.5"'), true)],
  clogs: ["Wooden clogs", "done:amsterdam", 1, legs("#2563b8", "#f2b63c")],
  kilt: ["Kilt", "on:highlands", 25, legs("#e8e4da", "#1b1b22", path("M11 41h18l2.5 14h-23z", "#1f6b45") + line("M10 46.5h20M9.5 51h21", "#d3202f", 1.3) + line("M14.5 41l-1.5 14M20 41v14M25.5 41l1.5 14", "#ffcb2e", .9))],
  jeans: ["Jeans and boots", "in:US", 25, legs("#3b6ea8", "#7a4322", line("M13.5 44.5h13", "#e0a04a", .8, 'stroke-dasharray="1.5 1"'))],
  linen: ["Desert linen", "in:JO", 10, legs("#efe3c8", "#a36d40")],
  tango: ["Tango shoes", "done:buenos-aires", 1, legs("#17171d", "#d3202f")],
  snow: ["Snow trousers", "in:CA", 50, legs("#17a2c4", "#2a2f3a", line("M13.5 47h6M20.5 47h6", "#fff", 1.3))],
  silk: ["Silk trousers", "on:silk-road", 100, legs("#7b3fb5", "#ffcb2e", line("M14 58h5M21 58h5", "#ffcb2e", 1.5))],
  golden: ["Golden shoes", "km", 250, legs("#1d2b45", "#ffc41f")],
};

const FRIENDS = {
  none: ["Nobody", null, 0, ""],
  dog: ["Dog", "km", 5, "🐕"],
  hedgehog: ["Hedgehog", "in:GB", 25, "🦔"],
  cat: ["Istanbul cat", "done:istanbul", 1, "🐈"],
  bear: ["Berlin bear", "done:berlin", 1, "🐻"],
  duck: ["Boston duckling", "done:boston", 1, "🐥"],
  penguin: ["Penguin", "done:cape-town", 1, "🐧"],
  fox: ["Shrine fox", "done:kyoto", 1, "🦊"],
  parrot: ["Parrot", "in:BR", 5, "🦜"],
  camel: ["Camel", "on:sahara", 50, "🐪"],
  llama: ["Llama", "on:inca", 25, "🦙"],
  panda: ["Panda", "on:great-wall", 50, "🐼"],
  elephant: ["Elephant", "on:golden-triangle", 50, "🐘"],
  lion: ["Lion", "on:safari", 100, "🦁"],
  kangaroo: ["Kangaroo", "on:outback", 50, "🦘"],
  sheep: ["Sheep", "in:NZ", 25, "🐑"],
  reindeer: ["Reindeer", "on:norway", 50, "🦌"],
  seal: ["Seal", "on:iceland", 100, "🦭"],
  crocodile: ["Crocodile", "on:nile", 100, "🐊"],
  whale: ["Whale", "on:garden-route", 100, "🐳"],
  eagle: ["Bald eagle", "done:washington", 1, "🦅"],
  dragon: ["Dragon", "done:beijing", 1, "🐉"],
};

const WARDROBE = { hat: HATS, top: TOPS, pack: PACKS, legs: LEGS, friend: FRIENDS };
/** All things to wear, as {key: "hat:beret", slot, id, name, measure, target}. */
export const ITEMS = Object.entries(WARDROBE).flatMap(([slot, things]) => Object.entries(things).map(([id, [name, measure, target]]) => ({ key: `${slot}:${id}`, slot, id, name, measure, target })));

/** Only things that exist, and the plain ones for the rest. */
export const outfit = look => ({ body: look?.body === "woman" ? "woman" : "man",
  ...Object.fromEntries(Object.keys(WARDROBE).map(slot => [slot, Object.hasOwn(WARDROBE[slot], look?.[slot] ?? "") ? String(look[slot]) : PLAIN[slot]])) });
/** What someone has on, in words. */
export const wearing = look => { const on = outfit(look); return Object.keys(WARDROBE).filter(slot => on[slot] !== "none").map(slot => WARDROBE[slot][on[slot]][0]); };

const LONG_HAIR = path("M12 9q-2.4 7-1.4 12.2 4.4 2.4 9.4 1 5 1.4 9.4-1Q30.4 16 28 9z", HAIR) + line("M16.5 14.5q-.8 3 0 5.5M23.5 14.5q.8 3 0 5.5", "#6b4c38", .9);

/** The walker as SVG, seen from behind. room makes the picture wide enough for hats and company. */
export function drawWalker(look, room = false) {
  const on = outfit(look), get = slot => WARDROBE[slot][on[slot]][3], jacket = get("top"), below = get("legs"), friend = get("friend"), woman = on.body === "woman";
  const leg = (x, two) => `<g class="leg${two}">${line(`M${x} 42v23`, below.bare ? SKIN : below.colour, woman ? 5.8 : 6.5)}${line(`M${x - 2.5} 66h5`, below.shoe, 4.5)}</g>`;
  const arm = (d, x, two) => `<g class="arm${two}">${line(d, jacket.sleeve, woman ? 4.6 : 5.5)}${dot(x, 42, woman ? 2.4 : 2.8, SKIN)}</g>`;
  const slim = woman ? 'transform="translate(2.8) scale(.86 1)"' : "";  // everything on the upper body, so all tops fit both
  return `<svg viewBox="${room ? `${friend ? -4 : -16} -14 ${friend ? 84 : 72} 88` : "0 0 40 72"}" aria-hidden="true">
    ${oval(20, 68, 13, 3.4, "#0c2958", 'opacity=".28"')}${leg(woman ? 17 : 16.5, "")}${leg(woman ? 23 : 23.5, " two")}${below.over}
    <g ${slim}>${arm("M10 24 7 40", 6.8, " two")}${arm("M30 24l3 16", 33.2, "")}
    ${rect(10, 19, 20, 26, jacket.body, 'rx="7"')}${jacket.more}</g>
    ${dot(20, 10, 7.5, SKIN)}${path("M12.2 10.5a7.8 7.8 0 1 1 15.6 0c0 3-3 4.5-7.8 4.5s-7.8-1.5-7.8-4.5z", HAIR)}${woman ? LONG_HAIR : ""}${get("pack")}${get("hat")}
    ${friend ? `<g class="friend">${oval(56, 68, 11, 2.8, "#0c2958", 'opacity=".22"')}<text x="56" y="66" font-size="27" text-anchor="middle">${friend}</text></g>` : ""}</svg>`;
}

const TALL = ["helmet", "bearskin", "sombrero", "cowboy", "conical", "ranger", "bush"];  // hats that need more room in the picture
/** The same person from the front, as a round profile picture. */
export function drawFace(look) {
  const on = outfit(look), jacket = WARDROBE.top[on.top][3], [, , , behind, front = behind] = WARDROBE.hat[on.hat], friend = WARDROBE.friend[on.friend][3], woman = on.body === "woman";
  const ink = "#33241c", eye = x => dot(x, 13.6, 1.15, ink) + (woman ? line(`M${x - 1.5} 10.9q1.5-1 3 0`, HAIR, .7) : line(`M${x - 1.4} 11.2h2.8`, HAIR, .9));
  return `<svg viewBox="${TALL.includes(on.hat) ? "-4.5 -15 49 49" : on.hat === "none" ? "3 -3 34 34" : "0 -9.5 40 40"}" aria-hidden="true">${rect(-5, -15, 50, 50, "#bfe3ff")}
    ${woman ? path("M11 9q-3.4 11-1.6 19.5 10.6 3 21.2 0Q32.4 20 29 9 26 1 20 1T11 9z", HAIR) : ""}
    <g transform="translate(-2 3) scale(1.1 1)">${line("M11 25 7 42", jacket.sleeve, 6)}${line("M29 25l4 17", jacket.sleeve, 6)}${rect(10, 20, 20, 26, jacket.body, 'rx="7"')}${jacket.more}</g>
    ${rect(17, 18, 6, 7, "#d99f79", 'rx="3"')}${dot(12.2, 13.5, 1.7, SKIN)}${dot(27.8, 13.5, 1.7, SKIN)}${oval(20, 12.5, 7.9, 9, SKIN)}
    ${woman ? path("M11.6 12.5Q11 2.4 20 2.4t8.4 10.1q-1.6-5-6-6.7Q17.6 10.6 11.6 12.5z", HAIR) : path("M12 11.6Q10.8 2.6 20 2.6t8 9q-1.2-4.2-3.2-4.8-4.8 1.4-9.4.2Q13 8 12 11.6z", HAIR)}
    ${eye(17)}${eye(23)}${line("M17.4 17.3q2.6 2 5.2 0", woman ? "#b8434a" : "#9a5a45", 1.1)}
    <g transform="translate(0 -4)">${front}</g>${friend ? `<text x="30" y="28" font-size="10" text-anchor="middle">${friend}</text>` : ""}</svg>`;
}
