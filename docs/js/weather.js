// How weather changes your progress. These are game rules: tune them here.
// A headwind of 20 km/h slows you by 12%, a tailwind of 20 km/h helps by 6%.
import { heading } from "./geo.js";

const HEADWIND_PER_KMH = 0.006, TAILWIND_PER_KMH = 0.003, MAX_LOSS = 0.25, MAX_GAIN = 0.12;
const RAIN_LOSS = 0.02, SNOW_LOSS = 0.08, STEP_KM = 0.25;

export const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);
export const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);

/** Wind against you in km/h; negative means it pushes you along. wind_from is where it comes from. */
export const headwind = (weather, direction) => weather.wind_kmh * Math.cos((weather.wind_from - direction) * Math.PI / 180);

export function factor(weather, direction) {
  if (!weather) return 1;
  const h = headwind(weather, direction);
  let f = h > 0 ? 1 - Math.min(MAX_LOSS, h * HEADWIND_PER_KMH) : 1 + Math.min(MAX_GAIN, -h * TAILWIND_PER_KMH);
  if (SNOW_CODES.has(weather.code)) f -= SNOW_LOSS;
  else if (RAIN_CODES.has(weather.code)) f -= RAIN_LOSS;
  return f;
}

/** Walk beltKm from startKm, step by step, as the route turns in the wind.
 *  Gives [new position in km, average headwind]. Walking past the destination stops there. */
export function advance(points, startKm, beltKm, weather) {
  const total = points.at(-1)[2];
  let at = startKm, left = beltKm, windSum = 0;
  while (left > 1e-9 && at < total) {
    const direction = heading(points, at), f = factor(weather, direction);
    const step = Math.min(STEP_KM, left, (total - at) / f);
    if (weather) windSum += headwind(weather, direction) * step;
    at += step * f;
    left -= step;
  }
  if (total - at < 1e-6) at = total;
  const used = beltKm - left;
  return [at, weather && used ? windSum / used : null];
}
