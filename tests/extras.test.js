import assert from "node:assert/strict";
import { test } from "node:test";
import { replay } from "../docs/js/achievements.js";
import { cut, frame, review } from "../docs/js/year.js";

const walk = (at, belt_km, more = {}) => ({ at: `${at}T12:00:00+01:00`, belt_km, minutes: 60, from_km: 0, to_km: belt_km, line: 1, place: "A to B", weather: null, headwind: null, ...more });

test("winning earns medals", () => {
  const earned = replay([], { weeks: ["2026-12-14T00:00:00+01:00", "2026-12-07T00:00:00+01:00"], races: [] }).achievements.filter(a => a.earned_at);
  assert.deepEqual(earned.map(a => [a.key, a.earned_at.slice(0, 10)]), [["week", "2026-12-07"]]);
});

test("the year in review", () => {
  const r = review([walk("2025-12-31", 9), walk("2026-01-01", 2), walk("2026-01-02", 3, { from_km: 2, to_km: 5, arrived: true }), walk("2026-05-01", 6, { line: 2, place: "Rome" })], 2026, [{ at: "2026-05-01T1" }, { at: "2025-01-01T1" }]);
  assert.deepEqual([r.km, r.walks, r.days, r.streak, r.arrived, r.postcards], [11, 3, 3, 2, 1, 1]);
  assert.deepEqual([r.months[0], r.months[4], r.longest.place, r.places[0].place], [5, 6, "Rome", "Rome"]);
  assert.deepEqual(r.routes[0].parts, [[0, 2], [2, 5]]);
  assert.equal(review([], 2026).longest, null);
});

test("the map of the year holds every place", () => {
  assert.deepEqual(cut([[52, 5, 0], [52.1, 5, 10], [52.2, 5, 20]], 5, 15).length, 3);
  for (const places of [[[52, 5], [41.9, 12.5]], [[52, 5]], [[-33.9, 151.2], [40.7, -74]]]) {
    const { tiles, at } = frame(places, 1080, 500);
    for (const [x, y] of places.map(at)) assert.ok(x >= 69 && x <= 1011 && y >= 69 && y <= 431, `${x} ${y}`);
    assert.ok(tiles.length > 0 && tiles.length <= 40, String(tiles.length));
    assert.ok(tiles.every(t => /\/\d+\/\d+\/\d+\.png$/.test(t.url)));
  }
});
