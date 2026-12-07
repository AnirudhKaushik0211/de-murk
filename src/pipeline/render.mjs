// Whole-image render (design 7). Given an image, an EditState and the analysis, returns a new image.
// Every output pixel is a function of the input pixels and the validated state (design 10); there is no other pixel source.
import { buildPlan, renderRegion } from './ops.mjs';

export function renderImage(img, state, analysis, plan = buildPlan(state, analysis)) {
  const { width: W, height: H, data } = img;
  const out = new Uint8ClampedArray(W * H * 4);
  const clipped = renderRegion(data, out, W, H, 0, 0, W, H, plan);
  return { width: W, height: H, data: out, clipped: { low: clipped[0], high: clipped[1] } };
}
