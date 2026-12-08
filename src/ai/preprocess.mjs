// Model input tensors (M8). One deterministic definition, used by the browser workers and by the Node evaluation, so both runtimes get identical input
// tensors from identical decoded RGBA (the spike report found that library resizing differs between Node and the browser).
// Resampling is an area average (each output pixel averages the source area it covers, with fractional edge weights); float64 accumulation in a fixed
// order gives the same numbers in every JavaScript engine. DOM-free and Node-API-free.
export const IMAGENET = Object.freeze({ mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] });
export const DEPTH_SIDE = 518; // Depth Anything V2 small: longer side 518, both sides a multiple of 14
export const SEG_SIDE = 352; // CLIPSeg rd64: fixed 352 x 352
// Output size for the depth model: the longer side becomes 518, the shorter side keeps the aspect ratio, both rounded to a multiple of 14.
export function depthInputSize(w, h, side = DEPTH_SIDE, multiple = 14) {
  const s = side / Math.max(w, h);
  const r = (v) => Math.max(multiple, Math.round((v * s) / multiple) * multiple);
  return { width: r(w), height: r(h) };
}
// Weights of an area resample along one axis: for each output index, the list of [source index, weight] (weights sum to 1).
function axisWeights(n, m) {
  const scale = n / m;
  const out = [];
  for (let o = 0; o < m; o++) {
    const a = o * scale, b = (o + 1) * scale;
    const list = [];
    for (let i = Math.floor(a); i < Math.min(n, Math.ceil(b)); i++) {
      const w = Math.min(b, i + 1) - Math.max(a, i);
      if (w > 0) list.push([i, w / scale]);
    }
    out.push(list);
  }
  return out;
}
// rgba: Uint8 or Uint8Clamped array (w x h x 4). Returns Float32Array NCHW [1, 3, oh, ow], (v / 255 - mean) / std.
export function toTensorData(rgba, w, h, ow, oh, norm = IMAGENET) {
  const wx = axisWeights(w, ow), wy = axisWeights(h, oh);
  const tmp = new Float64Array(ow * h * 3); // horizontal pass
  for (let y = 0; y < h; y++) {
    for (let o = 0; o < ow; o++) {
      let r = 0, g = 0, b = 0;
      for (const [i, wt] of wx[o]) { const p = (y * w + i) * 4; r += rgba[p] * wt; g += rgba[p + 1] * wt; b += rgba[p + 2] * wt; }
      const q = (y * ow + o) * 3;
      tmp[q] = r; tmp[q + 1] = g; tmp[q + 2] = b;
    }
  }
  const plane = ow * oh;
  const out = new Float32Array(3 * plane);
  for (let o = 0; o < oh; o++) {
    for (let x = 0; x < ow; x++) {
      let r = 0, g = 0, b = 0;
      for (const [j, wt] of wy[o]) { const q = (j * ow + x) * 3; r += tmp[q] * wt; g += tmp[q + 1] * wt; b += tmp[q + 2] * wt; }
      const k = o * ow + x;
      out[k] = (r / 255 - norm.mean[0]) / norm.std[0];
      out[plane + k] = (g / 255 - norm.mean[1]) / norm.std[1];
      out[2 * plane + k] = (b / 255 - norm.mean[2]) / norm.std[2];
    }
  }
  return out;
}
export function depthInput(rgba, w, h) {
  const { width, height } = depthInputSize(w, h);
  return { width, height, data: toTensorData(rgba, w, h, width, height) };
}
export function segInput(rgba, w, h) {
  return { width: SEG_SIDE, height: SEG_SIDE, data: toTensorData(rgba, w, h, SEG_SIDE, SEG_SIDE) };
}
// CLIPSeg logits (one 352 x 352 map) -> a mask on a w x h grid: bilinear resize of the probability, then 0..255. Values at or above 255 * threshold are "in".
export function logitsToMask(logits, lw, lh, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(lh - 1, Math.max(0, ((y + 0.5) / h) * lh - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(lh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(lw - 1, Math.max(0, ((x + 0.5) / w) * lw - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(lw - 1, x0 + 1), tx = fx - x0;
      const l = (logits[y0 * lw + x0] * (1 - tx) + logits[y0 * lw + x1] * tx) * (1 - ty) + (logits[y1 * lw + x0] * (1 - tx) + logits[y1 * lw + x1] * tx) * ty;
      out[y * w + x] = Math.round(255 / (1 + Math.exp(-l)));
    }
  }
  return out;
}
// Binary mask at a threshold (default 0.5 probability), as the mask editor uses (0 or 255).
export function thresholdMask(soft, threshold = 0.5) {
  const t = Math.round(255 * threshold);
  const out = new Uint8Array(soft.length);
  let n = 0;
  for (let i = 0; i < soft.length; i++) if (soft[i] >= t) { out[i] = 255; n++; }
  return { data: out, coverage: n / soft.length };
}
