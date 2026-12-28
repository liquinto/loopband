import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { ALL, SETS, replay } from "../docs/js/achievements.js";
import { ITEMS, PLAIN, drawFace, drawWalker, outfit } from "../docs/js/wardrobe.js";
import { continentOf, countryAt, countryName, flag, spread } from "../docs/js/world.js";

const read = name => JSON.parse(readFileSync(new URL(`../docs/data/${name}.json`, import.meta.url), "utf8"));
const routes = read("routes"), cards = read("postcards"), byKey = new Map(routes.map(r => [r.key, r]));
const SPANS = [["US", 0], ["CA", 10], ["US", 30]];
const walk = (day, km, more = {}) => ({ at: `2026-06-${String(day).padStart(2, "0")}T12:30:00+02:00`, belt_km: km, minutes: km * 12, from_km: 0, to_km: km, weather: null, headwind: null, arrived: false, route_total: 40, ready_key: null, kind: null, spread: {}, card_titles: [], ...more });
const got = (list, key) => list.find(a => a.key === key).earned_at;

test("kilometres per country", () => {
  assert.deepEqual(spread(SPANS, 5, 35), { US: 10, CA: 20 });
  assert.deepEqual(spread(null, 0, 5), {});
  assert.equal(countryAt(SPANS, 9.9), "US");
  assert.equal(countryAt(SPANS, 10), "CA");
  assert.equal(countryAt(null, 1), null);
  assert.equal(flag("NL"), "🇳🇱");
  assert.equal(countryName("NL"), "the Netherlands");
  assert.equal(countryName("NL", true), "Netherlands");
});

test("walking somewhere earns clothes and achievements, on the day it happened", () => {
  const walks = [walk(1, 6, { spread: { FR: 6 } }), walk(2, 4, { spread: { JP: 4 }, ready_key: "tokyo" }),
    walk(3, 7, { spread: { JP: 7 }, ready_key: "tokyo", kind: "sights", arrived: true, card_titles: ["Tokyo Tower"] })];
  const { achievements, items } = replay(walks);
  assert.equal(got(items, "hat:beret"), walks[0].at);
  assert.equal(got(items, "top:happi"), walks[2].at);
  assert.equal(got(items, "hat:headband"), walks[2].at);
  assert.equal(got(items, "hat:sombrero"), null);
  assert.equal(got(achievements, "part2"), walks[1].at);
  assert.equal(got(achievements, "streak3"), walks[2].at);
  assert.equal(got(achievements, "own"), null);
  assert.equal(achievements.find(a => a.key === "towers").value, 1);
  assert.equal(replay([walk(1, 6, { arrived: true })]).achievements.find(a => a.key === "own").value, 1);
  assert.ok(items.filter(i => !i.measure).every(i => i.unlocked && !i.earned_at));
});

test("weekends, breaks and pace", () => {
  const { achievements } = replay([walk(6, 3, { minutes: 25 }), walk(7, 1), walk(20, 1, { minutes: 40 })]);  // 6 June 2026 is a Saturday
  for (const key of ["weekend", "brisk", "back", "stroll"]) assert.ok(got(achievements, key), key);
  assert.equal(got(replay([walk(7, 1), walk(8, 1)]).achievements, "weekend"), null);
});

test("everything can be earned", () => {
  const lands = new Set(routes.flatMap(r => r.countries.map(c => c[0]))), articles = new Set(routes.flatMap(r => r.stops.map(s => s[2])));
  assert.equal(new Set(ALL.map(a => a[0])).size, ALL.length);
  for (const [key, measure, target] of [...ALL.map(a => [a[0], a[4], a[5]]), ...ITEMS.filter(i => i.measure).map(i => [i.key, i.measure, i.target])]) {
    const [kind, what] = measure.split(":");
    if (kind === "in") assert.ok(lands.has(what), key);
    if (kind === "done") assert.ok(byKey.has(what), `${key}: ${what}`);
    if (kind === "on") assert.ok(byKey.get(what)?.total_km >= target, `${key}: ${what}`);
    if (kind === "set") assert.ok(SETS[what].filter(t => articles.has(t)).length >= target, key);
  }
  for (const t of Object.values(SETS).flat()) assert.ok(articles.has(t), t);
  const measured = new Set(ALL.map(a => a[4]));
  assert.ok(lands.size >= 30 && articles.size >= 350 && measured.size);
});

test("the ready-made routes are complete", () => {
  assert.equal(readdirSync(new URL("../docs/data/routes/", import.meta.url)).length, routes.length);
  for (const r of routes) {
    assert.ok(existsSync(new URL(`../docs/data/routes/${r.key}.json`, import.meta.url)), r.key);
    const line = read(`routes/${r.key}`);
    assert.ok(line.length > 20 && line.length <= 60000 && r.title.length <= 60 && r.key.length <= 40, r.key);
    assert.ok(line.every((p, i) => p.length === 3 && p.every(Number.isFinite) && (!i || p[2] >= line[i - 1][2])), r.key);
    assert.ok(Math.abs(line.at(-1)[2] - r.total_km) < 0.01 && r.stops[0][1] === 0 && r.stops.at(-1)[1] === r.total_km, r.key);
    assert.ok(r.stops.every((s, i) => !i || s[1] > r.stops[i - 1][1]), `${r.key}: stops in order`);
    assert.ok(["sights", "journey"].includes(r.kind) && r.countries.length && r.countries[0][1] === 0 && r.countries.every(([c]) => continentOf(c)), r.key);
    assert.ok(/^https:\/\/\w+\.wikimedia\.org\//.test(r.photo.photo) && r.photo.photo_page && r.photo.maker && r.photo.licence, `${r.key}: photo`);
    for (const [name, , article] of r.stops) if (article) assert.ok(cards[article]?.story && cards[article].link, `${r.key}: ${name}`);
  }
});

test("outfits: only what exists, and all of it can be drawn", () => {
  assert.deepEqual(outfit(null), PLAIN);
  assert.deepEqual(outfit({ hat: "constructor", top: "<b>", legs: "kilt" }), { ...PLAIN, legs: "kilt" });
  assert.equal(outfit({ body: "woman" }).body, "woman");
  for (const i of ITEMS) assert.ok(!/undefined|NaN|\[object/.test(drawWalker({ [i.slot]: i.id }, true) + drawFace({ body: "woman", [i.slot]: i.id })), i.key);
});
