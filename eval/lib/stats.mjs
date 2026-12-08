// Statistics for the evaluation (eval-plan 10): paired summaries, seeded percentile bootstrap, Wilcoxon signed-rank, Wilson interval, Kendall tau-b.
export const BOOTSTRAP = Object.freeze({ resamples: 10000, seed: 20260101, alpha: 0.05 });
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function mean(v) { let s = 0; for (const x of v) s += x; return s / v.length; }
export function medianOf(v) {
  const s = Float64Array.from(v).sort();
  const n = s.length;
  if (!n) return NaN;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}
// Percentile bootstrap interval of the median: B resamples with replacement, seeded; the interval is the 2.5th and 97.5th percentile of the B medians
// (lower = sorted[floor(0.025 B)], upper = sorted[ceil(0.975 B) - 1]).
export function bootstrapMedianCI(values, { resamples = BOOTSTRAP.resamples, seed = BOOTSTRAP.seed, alpha = BOOTSTRAP.alpha } = {}) {
  const n = values.length;
  const rnd = mulberry32(seed);
  const meds = new Float64Array(resamples);
  const buf = new Float64Array(n);
  for (let b = 0; b < resamples; b++) {
    for (let i = 0; i < n; i++) buf[i] = values[Math.floor(rnd() * n)];
    buf.sort();
    meds[b] = n % 2 ? buf[(n - 1) / 2] : (buf[n / 2 - 1] + buf[n / 2]) / 2;
  }
  meds.sort();
  return { lo: meds[Math.floor((alpha / 2) * resamples)], hi: meds[Math.ceil((1 - alpha / 2) * resamples) - 1] };
}
// Wilcoxon signed-rank test on paired differences (zeros dropped). Returns W+, W-, n, and a two-sided p value: exact (full enumeration of the
// signed-rank distribution) when n <= 25 and there are no ties among |d|, otherwise the normal approximation with tie correction and continuity correction.
export function wilcoxonSignedRank(diffs) {
  const d = diffs.filter((x) => x !== 0 && Number.isFinite(x));
  const n = d.length;
  if (n === 0) return { n: 0, wPlus: 0, wMinus: 0, p: 1, method: 'none' };
  const idx = d.map((x, i) => i).sort((a, b) => Math.abs(d[a]) - Math.abs(d[b]));
  const ranks = new Float64Array(n);
  let tieTerm = 0, hasTies = false;
  for (let i = 0; i < n;) {
    let j = i;
    while (j + 1 < n && Math.abs(d[idx[j + 1]]) === Math.abs(d[idx[i]])) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[idx[k]] = r;
    const t = j - i + 1;
    if (t > 1) { hasTies = true; tieTerm += t * t * t - t; }
    i = j + 1;
  }
  let wPlus = 0, wMinus = 0;
  for (let i = 0; i < n; i++) { if (d[i] > 0) wPlus += ranks[i]; else wMinus += ranks[i]; }
  const w = Math.min(wPlus, wMinus);
  if (n <= 25 && !hasTies) {
    const maxW = (n * (n + 1)) / 2;
    const counts = new Float64Array(maxW + 1);
    counts[0] = 1;
    for (let r = 1; r <= n; r++) for (let s = maxW; s >= r; s--) counts[s] += counts[s - r];
    let le = 0;
    for (let s = 0; s <= w; s++) le += counts[s];
    return { n, wPlus, wMinus, p: Math.min(1, (2 * le) / 2 ** n), method: 'exact' };
  }
  const mu = (n * (n + 1)) / 4;
  const sigma = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24 - tieTerm / 48);
  const z = (Math.abs(w - mu) - 0.5) / sigma;
  return { n, wPlus, wMinus, p: Math.min(1, 2 * (1 - normalCdf(Math.max(0, z)))), method: 'normal' };
}
export function normalCdf(z) {
  // Abramowitz and Stegun 26.2.17 is too coarse for tails; use erf from a high-accuracy series/continued fraction (W. J. Cody style via erfc).
  return 0.5 * erfc(-z / Math.SQRT2);
}
function erfc(x) {
  // Numerical Recipes erfc with fractional error below 1.2e-7 everywhere (Chebyshev fit).
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}
// Wilson score interval for k successes of n (z = 1.96).
export function wilson(k, n, z = 1.959963984540054) {
  if (n === 0) return { p: NaN, lo: NaN, hi: NaN };
  const p = k / n;
  const den = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return { p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}
// Kendall tau-b between two score vectors over the same items.
export function kendallTauB(x, y) {
  const n = x.length;
  let c = 0, d = 0, tx = 0, ty = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = Math.sign(x[i] - x[j]), b = Math.sign(y[i] - y[j]);
    if (a === 0 && b === 0) continue;
    if (a === 0) tx++; else if (b === 0) ty++; else if (a === b) c++; else d++;
  }
  const den = Math.sqrt((c + d + tx) * (c + d + ty));
  return den === 0 ? NaN : (c - d) / den;
}
// Paired summary of first-arm and second-arm values where LOWER is better (for example dE00). diff = second - first, so positive means the first arm is better.
export function pairedSummary(first, second, { lowerBetter = true, bootstrap = BOOTSTRAP } = {}) {
  const n = first.length;
  const diff = new Float64Array(n);
  let wins = 0, ties = 0;
  for (let i = 0; i < n; i++) {
    diff[i] = lowerBetter ? second[i] - first[i] : first[i] - second[i];
    if (diff[i] > 0) wins++; else if (diff[i] === 0) ties++;
  }
  const ci = bootstrapMedianCI(diff, bootstrap);
  return { n, medianImprovement: medianOf(diff), meanImprovement: mean(diff), ci, winRate: wins / n, ties, wilcoxon: wilcoxonSignedRank(Array.from(diff)) };
}
