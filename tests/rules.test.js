import assert from "node:assert/strict";
import { test } from "node:test";
import { replay, streaks } from "../docs/js/achievements.js";
import * as geo from "../docs/js/geo.js";
import { advance, factor } from "../docs/js/weather.js";
import { choosePhoto, describe, label, pick, spread, tidy, tilesOf, words } from "../docs/js/services.js";

const near = (a, b, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const NORTH = geo.measure([[52, 5], [52.5, 5]]);
const weather = (wind_kmh, wind_from, code = 3, temp = 8) => ({ wind_kmh, wind_from, code, temp });

test("geometry", () => {
  near(NORTH.at(-1)[2], 55.6, 0.1);
  near(geo.heading(NORTH, 10), 0, 0.01);
  near(geo.position(NORTH, NORTH.at(-1)[2] / 2)[0], 52.25, 0.001);
  near(geo.bearing([52, 5], [52, 6]), 90, 1);
  const line = [...Array(50).keys()].map(i => [52 + i / 1000, 5]).concat([...Array(49).keys()].map(i => [52.049, 5.001 + i / 1000]));
  const small = geo.simplify(geo.measure(line, 12));
  assert.equal(small.length, 3);
  near(small.at(-1)[2], 12);
});

test("wind from the front slows, from behind helps", () => {
  near(advance(NORTH, 0, 10, weather(20, 0))[0], 8.8);
  const [behind, wind] = advance(NORTH, 0, 10, weather(20, 180));
  near(behind, 10.6);
  near(wind, -20);
  near(advance(NORTH, 0, 10, weather(20, 90))[0], 10);
  assert.deepEqual(advance(NORTH, 0, 10, null).map(v => v && Math.round(v * 1e6) / 1e6), [10, null]);
  near(factor(weather(300, 0), 0), 0.75);
  assert.equal(advance(NORTH, 50, 90, null)[0], NORTH.at(-1)[2]);
});

test("streaks and weather achievements use the walker's own clock", () => {
  const w = (at, more) => ({ at, belt_km: 1, weather: null, headwind: null, arrived: false, route_total: 9, ...more });
  const got = Object.fromEntries(replay([w("2026-12-29T12:00:00+01:00"), w("2026-12-30T12:00:00+01:00"), w("2026-12-30T18:00:00+01:00"),
    w("2026-12-31T06:30:00+01:00", { weather: weather(30, 0, 73, -2), headwind: 25 })]).achievements.map(a => [a.key, a.earned_at]));
  for (const k of ["streak3", "snow", "frost", "headwind", "early"]) assert.ok(got[k], k);
  for (const k of ["streak7", "tailwind", "late"]) assert.equal(got[k], null, k);
  assert.deepEqual(streaks(["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-27"], "2026-12-28"), [1, 3]);
  assert.deepEqual(streaks(["2026-12-20"], "2026-12-28"), [0, 1]);
  assert.deepEqual(streaks([], "2026-12-28"), [0, 0]);
});

test("names of places", () => {
  assert.equal(label({ name: "", address: { road: "Domplein", house_number: "29", city: "Utrecht" }, display_name: "x" }), "Domplein 29, Utrecht");
  assert.equal(label({ name: "Utrecht", address: { city: "Utrecht" }, display_name: "x" }), "Utrecht");
  assert.equal(tidy("Utrecht (Dutch: [ˈytrɛxt] (listen)) is a city ."), "Utrecht is a city.");
  assert.deepEqual([...words("Kasteel de Haar")], [...words("De Haar Castle")]);
});

test("what is worth showing on the map", () => {
  assert.equal(describe("poi", { subclass: "attraction", name: "Molen De Ster" })[0], "windmill");
  assert.equal(describe("poi", { class: "place_of_worship", subclass: "muslim", name: "Ulu" })[2], "Mosque");
  assert.equal(describe("poi", { subclass: "cafe" }), null);
  assert.equal(describe("poi", { subclass: "museum", name: "Музей", "name:en": "Museum" })[3], "Museum");
  const part = NORTH.map(p => [...p]).slice(0, 1).concat([[...geo.position(NORTH, 2), 2]]);
  const chosen = pick([["cafe", "☕", "Café", "A", 52.005, 5], ["castle", "🏰", "Castle", "B", 52.006, 5.005], ["cafe", "☕", "Café", "C", 52.0051, 5], ["castle", "🏰", "Castle", "Far", 52.1, 5]], part);
  assert.deepEqual(chosen.map(p => p.name), ["B", "A"]);
  assert.ok(tilesOf(part).length >= 2);
});

test("the street photo looks the way you walk, and only comes from Mapillary", () => {
  const photo = (id, angle, host = "scontent.xx.fbcdn.net") => ({ id, thumb_1024_url: `https://${host}/${id}.jpg`, computed_compass_angle: angle, geometry: { coordinates: [5, 52] }, captured_at: 1 });
  assert.equal(choosePhoto([photo(1, 180), photo(2, 350), photo(3, 0, "evil.example")], [52, 5], 0).id, 2);
});

test("stories: the best first, never on top of each other, more where there is more to see", () => {
  const city = [...Array(200).keys()].map(i => [`S${i}`, (i * 37) % 200, i / 100]);
  const chosen = spread(city), at = chosen.map(o => o[2]).sort((a, b) => a - b);
  assert.equal(chosen[0][1], 199);
  assert.ok(chosen.length >= 20 && chosen.length <= 32, String(chosen.length));
  assert.ok(at.every((km, i) => !i || km - at[i - 1] >= 0.05 - 1e-9));
  assert.equal(spread([["A", 1, 1], ["B", 2, 1.01]], [0.2]).length, 1);
  assert.equal(spread([["A", 1, 0.21]], [0.2]).length, 0);
});
