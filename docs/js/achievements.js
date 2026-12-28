// Achievements, worked out by replaying someone's walks in order.
// Nothing is stored, so undoing a mistyped walk also takes back what it earned.
// Distances count what your legs did (treadmill km), not the wind-adjusted km.
import { RAIN_CODES, SNOW_CODES } from "./weather.js";

// key, icon, title, what to do, what is measured, target
export const ALL = [
  ["first", "👟", "First steps", "Log your first walk", "walks", 1],
  ["km10", "🔥", "Warmed up", "Walk 10 km in total", "km", 10],
  ["km42", "🏅", "Marathon", "Walk 42.2 km in total", "km", 42.2],
  ["km100", "💯", "Hundred", "Walk 100 km in total", "km", 100],
  ["km250", "🥾", "Seven-league boots", "Walk 250 km in total", "km", 250],
  ["km500", "🧭", "Long hauler", "Walk 500 km in total", "km", 500],
  ["km1000", "🚀", "Thousand", "Walk 1,000 km in total", "km", 1000],
  ["one5", "⚡", "Five in one go", "Walk 5 km in one walk", "longest", 5],
  ["one10", "💪", "Ten in one go", "Walk 10 km in one walk", "longest", 10],
  ["streak3", "🌱", "Three in a row", "Walk 3 days in a row", "streak", 3],
  ["streak7", "🎯", "Full week", "Walk 7 days in a row", "streak", 7],
  ["streak30", "👑", "Full month", "Walk 30 days in a row", "streak", 30],
  ["arrive1", "📍", "Arrived", "Complete a route", "arrivals", 1],
  ["arrive5", "🌍", "Seasoned traveller", "Complete 5 routes", "arrivals", 5],
  ["far100", "🦅", "Far from home", "Complete a route of 100 km or more", "far", 1],
  ["cards5", "📮", "Pen pal", "Collect 5 postcards", "postcards", 5],
  ["cards25", "💌", "Full letterbox", "Collect 25 postcards", "postcards", 25],
  ["headwind", "🌬️", "Into the wind", "Walk against a 20 km/h headwind", "headwind", 1],
  ["tailwind", "⛵", "Blown along", "Walk with a 20 km/h tailwind", "tailwind", 1],
  ["rain", "🧦", "Wet socks", "Walk while it rains on your route", "rain", 1],
  ["snow", "⛄", "Snow boots", "Walk while it snows on your route", "snow", 1],
  ["frost", "🦌", "Red nose", "Walk while it freezes on your route", "frost", 1],
  ["early", "🐓", "Early bird", "Finish a walk before 7:00", "early", 1],
  ["late", "🦉", "Night walker", "Finish a walk after 22:00", "late", 1],
  ["week", "🏆", "Champion of the week", "Walk the most of everyone in your home in a week", "weeks", 1],
  ["race", "🥇", "First!", "Win a race in your home", "races", 1],
];

const dayNumber = date => Math.round(Date.parse(`${date}T00:00Z`) / 864e5);

/** walks: oldest first, with at, belt_km, weather, headwind, arrived, route_total and
 *  new_cards (postcards collected on that walk). at is the walker's local time.
 *  wins: when you won a week or a race, as {weeks: [time], races: [time]}. */
export function replay(walks, wins = {}) {
  const s = Object.fromEntries(ALL.map(a => [a[4], 0])), earned = {};
  let lastDay = null, run = 0;
  for (const w of walks) {
    s.walks += 1;
    s.km += w.belt_km;
    s.longest = Math.max(s.longest, w.belt_km);
    s.postcards += w.new_cards ?? 0;
    const day = dayNumber(w.at.slice(0, 10)), hour = Number(w.at.slice(11, 13));
    if (day !== lastDay) {
      run = lastDay !== null && day - lastDay === 1 ? run + 1 : 1;
      lastDay = day;
    }
    s.streak = Math.max(s.streak, run);
    if (w.arrived) {
      s.arrivals += 1;
      s.far += w.route_total >= 100;
    }
    if (w.weather) {
      s.headwind += w.headwind !== null && w.headwind >= 20;
      s.tailwind += w.headwind !== null && w.headwind <= -20;
      s.rain += RAIN_CODES.has(w.weather.code);
      s.snow += SNOW_CODES.has(w.weather.code);
      s.frost += w.weather.temp < 0;
    }
    s.early += hour >= 4 && hour < 7;
    s.late += hour >= 22 || hour < 4;
    for (const [key, , , , measure, target] of ALL) {
      if (!(key in earned) && s[measure] >= target - 1e-9) earned[key] = w.at;
    }
  }
  for (const [measure, key] of [["weeks", "week"], ["races", "race"]]) {
    const won = [...wins[measure] ?? []].sort();
    s[measure] = won.length;
    if (won.length) earned[key] = won[0];
  }
  return ALL.map(([key, icon, title, how, measure, target]) => ({
    key, icon, title, how, earned_at: earned[key] ?? null, value: Math.round(Math.min(s[measure], target) * 10) / 10, target }));
}

/** [current streak, longest streak] in days. Today may still be unwalked. */
export function streaks(dates, today) {
  const days = [...new Set(dates.map(dayNumber))].sort((a, b) => a - b);
  let best = 0, run = 0;
  days.forEach((d, i) => {
    run = i && d - days[i - 1] === 1 ? run + 1 : 1;
    best = Math.max(best, run);
  });
  return [days.length && dayNumber(today) - days.at(-1) <= 1 ? run : 0, best];
}
