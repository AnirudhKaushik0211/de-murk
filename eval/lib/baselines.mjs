// Baseline arms A0, A1, A2 (eval-plan 4). Defined now, frozen, not tuned. 8-bit sRGB code values throughout (no linearisation) for A1.
import { renderImage } from '../../src/pipeline/render.mjs';
import { identityState, setParam } from '../../src/core/schema.mjs';
export const BASELINE = Object.freeze({
  a1: Object.freeze({ chanLoPct: 0.005, chanHiPct: 0.995, chanMinSpan: 1, lumaLoPct: 0.01, lumaHiPct: 0.99, lumaMinSpan: 1, lumaWeights: [0.2126, 0.7152, 0.0722] }),
  // A2 is the product's own white-balance step (gray-world on the trimmed 5th to 95th lightness percentile set, design 7 step 3) at full strength, nothing else.
  a2: Object.freeze({ wbStrength: 1 }),
});
// Smallest code v with cumulative count >= ceil(p * N) (at least 1), from a 256-bin histogram.
export function histPercentile(hist, n, p) {
  const target = Math.max(1, Math.ceil(p * n));
  let cum = 0;
  for (let v = 0; v < 256; v++) { cum += hist[v]; if (cum >= target) return v; }
  return 255;
}
const clamp255 = (x) => (x < 0 ? 0 : x > 255 ? 255 : x);
// A1: generic one-click auto-enhance (eval-plan 4, row A1).
export function genericAutoEnhance(img, k = BASELINE.a1) {
  const { width, height, data } = img;
  const n = width * height;
  const out = new Uint8ClampedArray(data.length);
  out.set(data);
  // step 1: per-channel percentile stretch
  for (let c = 0; c < 3; c++) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) hist[data[4 * i + c]]++;
    const lo = histPercentile(hist, n, k.chanLoPct), hi = histPercentile(hist, n, k.chanHiPct);
    if (hi - lo < k.chanMinSpan) continue;
    const s = 255 / (hi - lo);
    for (let i = 0; i < n; i++) out[4 * i + c] = Math.round(clamp255((data[4 * i + c] - lo) * s));
  }
  // step 2: one affine map on all channels from the luma percentiles of the step-1 values
  const [wr, wg, wb] = k.lumaWeights;
  const yh = new Uint32Array(256);
  for (let i = 0; i < n; i++) yh[Math.round(wr * out[4 * i] + wg * out[4 * i + 1] + wb * out[4 * i + 2])]++;
  const ylo = histPercentile(yh, n, k.lumaLoPct), yhi = histPercentile(yh, n, k.lumaHiPct);
  if (yhi - ylo >= k.lumaMinSpan) {
    const s = 255 / (yhi - ylo);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[4 * i + c] = Math.round(clamp255((out[4 * i + c] - ylo) * s));
  }
  return { width, height, data: out };
}
export function grayWorld(img, analysis, k = BASELINE.a2) {
  return renderImage(img, setParam(identityState(), 'wb_strength', k.wbStrength), analysis);
}
