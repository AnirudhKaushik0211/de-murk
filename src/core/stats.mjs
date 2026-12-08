// Small statistics helpers (design 3: stats.mjs). Deterministic; inputs are typed arrays or arrays of numbers.

// Value at fraction p (0..1) of an already sorted array, linear interpolation between neighbours.
export function percentileSorted(sorted, p) {
  const n = sorted.length;
  if (n === 0) return NaN;
  if (n === 1) return sorted[0];
  const x = Math.min(1, Math.max(0, p)) * (n - 1);
  const i = Math.floor(x);
  const j = Math.min(n - 1, i + 1);
  return sorted[i] + (sorted[j] - sorted[i]) * (x - i);
}

export function sortedCopy(values) {
  const a = Float64Array.from(values);
  a.sort();
  return a;
}

export function percentile(values, p) { return percentileSorted(sortedCopy(values), p); }

export function mean(values) {
  let s = 0;
  for (let i = 0; i < values.length; i++) s += values[i];
  return values.length ? s / values.length : NaN;
}

export function median(values) { return percentile(values, 0.5); }

// Median absolute deviation, scaled to match the standard deviation of a normal distribution.
export function mad(values) {
  const m = median(values);
  const dev = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) dev[i] = Math.abs(values[i] - m);
  return 1.4826 * median(dev);
}

// Histogram of 8-bit codes read from an RGBA buffer, channel 0..2 (R, G, B). Sum of bins equals the pixel count.
export function histogram8(rgba, channel, bins = 256) {
  const h = new Uint32Array(bins);
  for (let i = channel; i < rgba.length; i += 4) h[Math.min(bins - 1, (rgba[i] * bins) >> 8)]++;
  return h;
}
