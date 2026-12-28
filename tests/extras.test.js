import assert from "node:assert/strict";
import { test } from "node:test";
import { replay } from "../docs/js/achievements.js";
import { finish, follow, note } from "../docs/js/ghost.js";
import { cut, frame, review } from "../docs/js/year.js";

const walk = (at, belt_km, more = {}) => ({ at: `${at}T12:00:00+01:00`, belt_km, minutes: 60, from_km: 0, to_km: belt_km, line: 1, place: "A to B", weather: null, headwind: null, ...more });

test("a trace keeps a note every 15 seconds and stays short", () => {
  const trace = [];
  assert.equal(note(trace, 0, 0), true);
  assert.equal(note(trace, 14, 0.01), false);
  assert.equal(note(trace, 15, 0.02), true);
  assert.equal(note(trace, 40, 0.01), false);  // never backwards
  for (let i = 2; i < 5000; i++) note(trace, i * 15, i * 0.02);
  assert.ok(trace.length <= 2000);
  assert.deepEqual(trace[0], [0, 0]);
  assert.ok(trace.every((p, i) => !i || (p[0] > trace[i - 1][0] && p[1] >= trace[i - 1][1])));
});

test("a trace follows the distance on the display", () => {
  assert.deepEqual(finish([[0, 0], [30, 0.05], [60, 0.1]], 90, 0.2, 0.4), [[0, 0], [30, 0.1], [60, 0.2], [90, 0.4]]);
  assert.equal(finish([], 90, 0.2, 0.4), null);
  assert.equal(finish(undefined, NaN, undefined, 3), null);
});

test("the ghost repeats the previous walk", () => {
  const ghost = follow({ trace: [[0, 0], [60, 0.05], [120, 0.2]], belt_km: 0.2, minutes: 2 });
  assert.equal(ghost.at(0), 0);
  assert.equal(ghost.at(30), 0.025);
  assert.ok(Math.abs(ghost.at(90) - 0.125) < 1e-9);
  assert.equal(ghost.at(500), 0.2);
  const steady = follow({ trace: null, belt_km: 5, minutes: 60 });
  assert.equal(steady.at(1800), 2.5);
  assert.equal(steady.seconds, 3600);
});

test("winning earns medals", () => {
  const earned = replay([], { weeks: ["2026-12-14T00:00:00+01:00", "2026-12-07T00:00:00+01:00"], races: [] }).filter(a => a.earned_at);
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
