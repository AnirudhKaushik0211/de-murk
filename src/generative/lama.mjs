// Object-removal model input and output (WIDE, M9; FR-41). LaMa (Carve/LaMa-ONNX lama_fp32.onnx, M0): inputs `image` float32 [1,3,512,512] with values 0..1 and
// `mask` float32 [1,1,512,512] (1 = fill this), output float32 [1,3,512,512] with values 0..255. This is the only code that turns a model output into RGB
// pixels (design 10, AC-24); everything around it (the square, the mask, the soft blend, the provenance map) is in pipeline/inpaint-geom.mjs.
export const SIDE = 512;
export const MODEL_PATH = 'Carve/LaMa-ONNX/lama_fp32.onnx';
const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
// rgb: Uint8Array(512*512*3) interleaved. mask: Uint8Array(512*512) with 0 or 1. Returns the two planar float arrays.
export function toTensors(rgb, mask) {
  const n = SIDE * SIDE;
  if (rgb.length !== n * 3 || mask.length !== n) throw new Error('the square must be 512 by 512');
  const image = new Float32Array(3 * n), m = new Float32Array(n);
  for (let i = 0; i < n; i++) { image[i] = rgb[i * 3] / 255; image[n + i] = rgb[i * 3 + 1] / 255; image[2 * n + i] = rgb[i * 3 + 2] / 255; m[i] = mask[i] ? 1 : 0; }
  return { image, mask: m };
}
// planar float32 values 0..255 -> interleaved Uint8 RGB. A model answer with a NaN is rejected (the caller shows an error and changes nothing).
export function planarToRgb(planar) {
  const n = SIDE * SIDE;
  if (planar.length !== 3 * n) throw new Error('unexpected model output size');
  const out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const v = planar[c * n + i]; if (v !== v) throw new Error('the model returned an invalid number'); out[i * 3 + c] = Math.round(clamp(v)); }
  return out;
}
