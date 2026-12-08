// CIEDE2000 between two images (eval-plan 6, primary metric). CIELAB D65 from the 8-bit sRGB codes, kL = kC = kH = 1, Sharma et al. 2005 formulation
// (src/core/colour.mjs, checked against the 34 published pairs in test/colour.test.mjs). Mean over all pixels; lower is better.
import { ciede2000, srgb8ToLab } from '../../src/core/colour.mjs';
import { checkInput, sameSize } from './common.mjs';
export function labOfImage(img) {
  checkInput(img);
  const n = img.width * img.height;
  const lab = new Float64Array(n * 3);
  const tmp = [0, 0, 0];
  const cache = new Map();
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const key = (img.data[p] << 16) | (img.data[p + 1] << 8) | img.data[p + 2];
    let v = cache.get(key);
    if (!v) { srgb8ToLab(img.data[p], img.data[p + 1], img.data[p + 2], tmp); v = [tmp[0], tmp[1], tmp[2]]; cache.set(key, v); }
    lab[3 * i] = v[0]; lab[3 * i + 1] = v[1]; lab[3 * i + 2] = v[2];
  }
  return lab;
}
export function meanDeltaE00Lab(labA, labB) {
  const n = labA.length / 3;
  let s = 0;
  for (let i = 0; i < n; i++) s += ciede2000(labA[3 * i], labA[3 * i + 1], labA[3 * i + 2], labB[3 * i], labB[3 * i + 1], labB[3 * i + 2]);
  return s / n;
}
export function meanDeltaE00(a, b) {
  if (!sameSize(a, b)) throw new Error('meanDeltaE00: size mismatch');
  return meanDeltaE00Lab(labOfImage(a), labOfImage(b));
}
