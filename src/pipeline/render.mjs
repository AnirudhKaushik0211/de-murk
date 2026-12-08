// Whole-image render (design 7). Given an image, an EditState and the analysis, returns a new image.
// Every output pixel is a function of the input pixels and the validated state (design 10); there is no other pixel source.
// `provenance` is the generated-pixel map of design 10: 0 = derived from the source. LITE has no generator, so it is always all zero.
import { buildPlan, renderRegion } from './ops.mjs';
// masks (optional): Map or MaskStore with the masks the state's regions refer to.
export function renderImage(img, state, analysis, plan = null, masks = null) {
  const p = plan || buildPlan(state, analysis, masks);
  const { width: W, height: H, data } = img;
  const out = new Uint8ClampedArray(W * H * 4);
  const clipped = renderRegion(data, out, W, H, 0, 0, W, H, p);
  return { width: W, height: H, data: out, clipped: { low: clipped[0], high: clipped[1] }, provenance: new Uint8Array(W * H) };
}
