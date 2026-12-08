// Shared helpers for the evaluation metrics (eval-plan 6). Images are {width, height, data} with RGBA 8-bit data (alpha 255).
import { downscale } from '../../src/pipeline/proxy.mjs';
export const METRIC_SIDE = 512;
// Both the output and the reference are reduced by this one function before any metric is computed (eval-plan 6).
export function toMetricSize(img) { return downscale(img, METRIC_SIDE); }
export function sameSize(a, b) { return a.width === b.width && a.height === b.height; }
// Round half to even, as numpy's np.round does (the pinned UCIQE/UIQM code uses np.round).
export function roundHalfEven(x) {
  const f = Math.floor(x);
  const d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}
export function checkInput(img, name = 'image') {
  if (!img || !(img.width > 0) || !(img.height > 0) || img.data.length !== img.width * img.height * 4) throw new Error(`${name}: not a valid RGBA image`);
}
