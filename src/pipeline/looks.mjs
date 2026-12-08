// Saved looks, adaptive fitting and the set consistency report (design 9.3; FR-17, FR-18; AC-12, AC-13).
// A look stores an EditState (never masks) and, for "same target" mode, the Lab statistics of the hero image's result.
// Adaptive fitting searches a small parameter subset per image so that the image's result approaches those statistics. Everything is deterministic.
import { setParam, getParam, cloneState, validateLook, parseLookText, normaliseText } from '../core/schema.mjs';
import { UweError } from '../core/errors.mjs';
import { ciede2000 } from '../core/colour.mjs';
import { median, mad } from '../core/stats.mjs';
import { downscale } from './proxy.mjs';
import { renderImage } from './render.mjs';
import { labStats } from './analyse.mjs';
import { SRGB_TO_LINEAR, linearToLab } from '../core/colour.mjs';
export const FIT_SIDE = 160; // fitting renders use a small reduced copy, which keeps one image near a second
export const FIT_PASSES = 3;
export const FIT_CANDIDATES = 7;
// The restricted subset of design 9.3, with the window each parameter may take while fitting.
export const FIT_SUBSET = Object.freeze([
  { id: 'red_recovery', min: 0, max: 1 },
  { id: 'wb_strength', min: 0, max: 1 },
  { id: 'dehaze', min: 0, max: 0.7 },
  { id: 'exposure', min: -1, max: 1 },
  { id: 'saturation', min: -0.5, max: 0.5 },
]);
export const TARGET_STD_WEIGHT = 0.5;
// ---- look files ----
// state: the EditState to store. Regions are never stored. Adaptive looks drop colour_match (design 9.3).
export function createLook({ name, state, mode = 'absolute', target = null, created = new Date().toISOString() }) {
  const s = cloneState(state);
  s.regions = [];
  s.use_depth = false;
  if (mode === 'adaptive') s.global.colour_match = null;
  const look = { format: 'uwlook', v: 1, name: normaliseText(name), created, mode, state: s, target };
  const r = validateLook(look);
  if (!r.ok) throw new UweError('E_LOOK', `The look could not be created: ${r.errors[0].path} ${r.errors[0].message}`, true);
  return r.value;
}
export function lookToText(look) { return JSON.stringify(look, null, 1); }
export { parseLookText };
// Target statistics for "same target" mode: Lab statistics of the hero image's result, plus its water-colour numbers (design 9.3).
export function targetFromResult(result, estimate) {
  const st = labStats(result);
  const hue = (Math.atan2(st.mean[2], st.mean[1]) * 180) / Math.PI;
  const fin = (x) => (Number.isFinite(x) ? Math.min(10, Math.max(0, x)) : 1);
  return {
    lab_mean: st.mean.map((x) => Math.round(x * 1000) / 1000),
    lab_std: st.std.map((x) => Math.round(x * 1000) / 1000),
    cast_hue: Math.round(((hue + 360) % 360) * 100) / 100,
    attenuation: { rg: Math.round(fin(estimate.rg) * 1000) / 1000, bg: Math.round(fin(estimate.bg) * 1000) / 1000 },
  };
}
// ---- coordinate search (design 9.3) ----
// subset: [{id, min, max, start}], objective(values: {id: number}) -> number (lower is better). Each pass tries `candidates` evenly spaced values
// per parameter: the whole range on the first pass, then a window around the current best that shrinks by a factor of 3 per pass. Ties keep the
// earlier candidate. The number of objective calls is exactly passes x subset size x candidates.
export function coordinateSearch(objective, subset, passes = FIT_PASSES, candidates = FIT_CANDIDATES) {
  const values = {};
  for (const p of subset) values[p.id] = Math.min(p.max, Math.max(p.min, p.start === undefined ? p.min : p.start));
  let best = Infinity;
  let calls = 0;
  for (let pass = 0; pass < passes; pass++) {
    for (const p of subset) {
      const range = p.max - p.min;
      const half = pass === 0 ? range / 2 : range / 2 / 3 ** pass;
      const centre = pass === 0 ? p.min + range / 2 : values[p.id];
      const lo = Math.max(p.min, centre - half);
      const hi = Math.min(p.max, centre + half);
      let bestV = values[p.id];
      for (let k = 0; k < candidates; k++) {
        const v = lo + ((hi - lo) * k) / (candidates - 1);
        const trial = { ...values, [p.id]: v };
        const s = objective(trial);
        calls++;
        if (s < best - 1e-12) { best = s; bestV = v; }
      }
      values[p.id] = bestV;
    }
  }
  return { values, score: best, evaluations: calls };
}
// Objective of design 9.3: CIEDE2000 between the result's Lab mean and the target mean, plus 0.5 times the mean absolute difference of the Lab
// standard deviations in units of the target's.
export function targetObjective(target) {
  const [tl, ta, tb] = target.lab_mean;
  return (st) => {
    const de = ciede2000(st.mean[0], st.mean[1], st.mean[2], tl, ta, tb);
    let sd = 0;
    for (let c = 0; c < 3; c++) sd += Math.abs(st.std[c] - target.lab_std[c]) / Math.max(1, target.lab_std[c]);
    return de + TARGET_STD_WEIGHT * (sd / 3);
  };
}
// Fits one image to a look. entry: {proxy, analysis}. Returns {state, score, evaluations}. For an absolute look the stored state is returned unchanged.
export function fitLook(look, entry) {
  if (look.mode === 'absolute') return { state: cloneState(look.state), score: null, evaluations: 0, mode: 'absolute' };
  const small = downscale(entry.proxy, FIT_SIDE);
  const obj = targetObjective(look.target);
  const base = cloneState(look.state);
  const toState = (values) => { let s = cloneState(base); for (const [id, v] of Object.entries(values)) s = setParam(s, id, v); return s; };
  const subset = FIT_SUBSET.map((p) => ({ ...p, start: Math.min(p.max, Math.max(p.min, getParam(base, p.id))) }));
  const r = coordinateSearch((values) => obj(labStats(renderImage(small, toState(values), entry.analysis), { maxSamples: 20000 })), subset);
  return { state: toState(r.values), score: r.score, evaluations: r.evaluations, mode: 'adaptive' };
}
// ---- consistency (design 9.3) ----
// Descriptor of one rendered image: median L*, a*, b* over the central 80 percent (10 to 90 percent of width and height), clipped pixels excluded.
export function descriptor(img) {
  const { width: w, height: h, data } = img;
  const x0 = Math.floor(w * 0.1), x1 = Math.ceil(w * 0.9), y0 = Math.floor(h * 0.1), y1 = Math.ceil(h * 0.9);
  const cap = Math.max(1, Math.ceil(((x1 - x0) * (y1 - y0)) / 60000));
  const L = [], A = [], B = [];
  const lab = [0, 0, 0];
  for (let y = y0; y < y1; y += cap) for (let x = x0; x < x1; x += cap) {
    const p = (y * w + x) * 4;
    const r = data[p], g = data[p + 1], b = data[p + 2];
    if (r === 0 || r === 255 || g === 0 || g === 255 || b === 0 || b === 255) continue;
    linearToLab(SRGB_TO_LINEAR[r], SRGB_TO_LINEAR[g], SRGB_TO_LINEAR[b], lab);
    L.push(lab[0]); A.push(lab[1]); B.push(lab[2]);
  }
  if (!L.length) return [50, 0, 0];
  return [median(L), median(A), median(B)];
}
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const MAX_FULL_PAIRS_IMAGES = 60;
export const SAMPLED_PAIRS = 1770;
const dE = (a, b) => ciede2000(a[0], a[1], a[2], b[0], b[1], b[2]);
// descs: [[L, a, b]]. Consistency = mean pairwise CIEDE2000 (all pairs, or a fixed seeded sample of 1770 pairs above 60 images).
export function spread(descs, seed = 1) {
  const n = descs.length;
  if (n < 2) return { spread: 0, pairs: 0 };
  let sum = 0, pairs = 0;
  if (n <= MAX_FULL_PAIRS_IMAGES) {
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { sum += dE(descs[i], descs[j]); pairs++; }
  } else {
    const rnd = seededRandom(seed);
    for (let k = 0; k < SAMPLED_PAIRS; k++) {
      const i = Math.floor(rnd() * n);
      let j = Math.floor(rnd() * (n - 1));
      if (j >= i) j++;
      sum += dE(descs[i], descs[j]); pairs++;
    }
  }
  return { spread: sum / pairs, pairs };
}
// Distance of each image to the median descriptor and the outliers (distance above the median plus 2 MAD, and above 1 dE so that a very tight set
// does not flag images that are visually the same).
export function consistency(descs, names, seed = 1) {
  const s = spread(descs, seed);
  const med = [median(descs.map((d) => d[0])), median(descs.map((d) => d[1])), median(descs.map((d) => d[2]))];
  const dist = descs.map((d) => dE(d, med));
  const m = median(dist), sc = mad(dist);
  const limit = m + 2 * sc;
  return {
    n: descs.length, spread: s.spread, pairs: s.pairs, medianDescriptor: med,
    perImage: descs.map((d, i) => ({ name: names[i], descriptor: d, distance: dist[i], outlier: dist[i] > limit && dist[i] > 1 })),
    outlierLimit: limit,
  };
}
// Before/after report for a set. before, after: arrays of rendered or original images (same order as names).
export function setConsistency(beforeImgs, afterImgs, names, seed = 1) {
  const b = consistency(beforeImgs.map(descriptor), names, seed);
  const a = consistency(afterImgs.map(descriptor), names, seed);
  return {
    before: b, after: a,
    ratio: b.spread > 1e-9 ? a.spread / b.spread : 1,
    note: 'A set of different scenes is allowed to differ. A lower spread is not always better.',
  };
}
