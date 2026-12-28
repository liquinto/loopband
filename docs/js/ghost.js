// The ghost: a second walker who repeats your previous walk. A trace is a list of
// [seconds walked, treadmill km], kept while you walk and saved with the walk.

const EVERY = 15, LONGEST = 2000;  // seconds between two notes; most notes in a trace

/** Notes how far you are. Says whether something was added. */
export function note(trace, seconds, km) {
  const last = trace.at(-1);
  if (last && (seconds - last[0] < EVERY || km < last[1])) return false;
  trace.push([Math.round(seconds), Math.round(km * 1000) / 1000]);
  if (trace.length > LONGEST) for (let i = trace.length - 2; i > 0; i -= 2) trace.splice(i, 1);  // a very long walk: half is enough
  return true;
}

/** The trace to save. km is the distance on the treadmill's display, which may differ a little. */
export function finish(trace, seconds, counted, km) {
  if (!trace?.length || !(counted > 0) || !(seconds >= EVERY)) return null;
  const scale = km / counted, before = trace.filter(([s, d]) => s > 0 && s < seconds && d <= counted);
  return [[0, 0], ...before, [Math.round(seconds), counted]].map(([s, d]) => [s, Math.round(d * scale * 1000) / 1000]);
}

/** Follows an earlier walk: at(seconds) is how far it was by then. Without a trace, its average speed counts. */
export function follow({ trace, belt_km, minutes }) {
  const line = trace?.length > 1 ? trace : [[0, 0], [minutes * 60, belt_km]], [seconds, km] = line.at(-1);
  return { seconds, km, at(now) {
    const i = line.findIndex(p => p[0] >= now);
    if (i < 0) return km;
    if (i === 0) return line[0][1];
    const [a, b] = [line[i - 1], line[i]];
    return a[1] + (b[1] - a[1]) * (now - a[0]) / (b[0] - a[0] || 1);
  } };
}
