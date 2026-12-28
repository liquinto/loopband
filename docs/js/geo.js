// Distances, bearings and positions along a route.
// A route is a list of points [lat, lon, km], where km is the distance from the start.

const EARTH_KM = 6371, rad = Math.PI / 180;
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));

export function distanceKm(a, b) {
  const lat1 = a[0] * rad, lat2 = b[0] * rad;
  const h = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((b[1] - a[1]) * rad / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Compass direction from a to b, in degrees (0 = north, 90 = east). */
export function bearing(a, b) {
  const lat1 = a[0] * rad, lat2 = b[0] * rad, d = (b[1] - a[1]) * rad;
  const y = Math.sin(d) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(d);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

const round = (v, digits) => Number(v.toFixed(digits));

/** Add the running distance to [lat, lon] pairs, scaled to totalKm if given. */
export function measure(coords, totalKm) {
  let km = 0;
  const points = coords.map((c, i) => {
    if (i) km += distanceKm(coords[i - 1], c);
    return [c[0], c[1], km];
  });
  const scale = totalKm && km ? totalKm / km : 1;
  return points.map(p => [round(p[0], 6), round(p[1], 6), round(p[2] * scale, 4)]);
}

/** Drop points that barely change the line (Ramer-Douglas-Peucker). The km values are kept. */
export function simplify(points, toleranceKm = 0.008) {
  if (points.length < 3) return points;
  const keep = new Set([0, points.length - 1]), stack = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop(), a = points[first], b = points[last];
    const sx = 111.32 * Math.cos(a[0] * rad);
    const bx = (b[1] - a[1]) * sx, by = (b[0] - a[0]) * 111.32, length2 = bx * bx + by * by;
    let worst = 0, index = null;
    for (let i = first + 1; i < last; i++) {
      const px = (points[i][1] - a[1]) * sx, py = (points[i][0] - a[0]) * 111.32;
      const t = length2 ? clamp((px * bx + py * by) / length2, 0, 1) : 0;
      const d = Math.hypot(px - t * bx, py - t * by);
      if (d > worst) { worst = d; index = i; }
    }
    if (index !== null && worst > toleranceKm) {
      keep.add(index);
      stack.push([first, index], [index, last]);
    }
  }
  return [...keep].sort((a, b) => a - b).map(i => points[i]);
}

/** The [lat, lon] at a distance along the route. */
export function position(points, km) {
  let low = 0, high = points.length - 1;
  if (km <= points[0][2]) return points[0].slice(0, 2);
  if (km >= points[high][2]) return points[high].slice(0, 2);
  while (high - low > 1) { const mid = (low + high) >> 1; points[mid][2] <= km ? low = mid : high = mid; }
  const a = points[low], b = points[high], t = b[2] > a[2] ? (km - a[2]) / (b[2] - a[2]) : 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** [km along the route, km away from it] of the place where the route passes closest. */
export function nearest(points, spot) {
  let best = [points[0][2], distanceKm(points[0], spot)];
  const sx = 111.32 * Math.cos(spot[0] * rad);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const bx = (b[1] - a[1]) * sx, by = (b[0] - a[0]) * 111.32;
    const px = (spot[1] - a[1]) * sx, py = (spot[0] - a[0]) * 111.32, length2 = bx * bx + by * by;
    const t = length2 ? clamp((px * bx + py * by) / length2, 0, 1) : 0;
    const away = Math.hypot(px - t * bx, py - t * by);
    if (away < best[1]) best = [a[2] + (b[2] - a[2]) * t, away];
  }
  return best;
}

/** The direction you walk at a point, looking a short stretch ahead. */
export function heading(points, km, ahead = 0.25) {
  const total = points.at(-1)[2], start = Math.max(0, Math.min(km, total - ahead));
  return bearing(position(points, start), position(points, Math.min(total, start + ahead)));
}

/** The outline of a route, for a small drawing. */
export function shape(points) {
  let tolerance = points.at(-1)[2] / 400;
  while (points.length > 70) { points = simplify(points, tolerance); tolerance *= 1.5; }
  return points.map(p => p.slice(0, 2));
}
