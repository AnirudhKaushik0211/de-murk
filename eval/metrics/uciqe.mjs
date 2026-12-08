// UCIQE (Yang and Sowmya 2015), a port of the definitions in the pinned reference implementation (eval-plan 6.1):
// xueleichen/PSNR-SSIM-UCIQE-UIQM-Python, commit a5913356e54db4ace17cbc1398348d14726e21b0, nevaluate.py (MIT).
// CIELAB conversion follows scikit-image rgb2lab (D65, 2 degree white point 0.95047, 1, 1.08883; sRGB matrix of that library).
// UCIQE = 0.4680 sigma_c + 0.2745 con_l + 0.2576 mu_s, with the population standard deviation of chroma, con_l = mean of the top n L values minus the mean of
// the bottom n, n = round(0.01 N) (round half to even, as np.round), and mu_s the mean of chroma / L with 0 where chroma or L is 0.
import { checkInput, roundHalfEven } from './common.mjs';
export const UCIQE_COEFFS = Object.freeze({ c1: 0.4680, c2: 0.2745, c3: 0.2576 });
const M = [[0.412453, 0.357580, 0.180423], [0.212671, 0.715160, 0.072169], [0.019334, 0.119193, 0.950227]];
const WHITE = [0.95047, 1.0, 1.08883];
const LIN = new Float64Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92; }
const lf = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
export function rgb8ToLabSk(r, g, b) {
  const lr = LIN[r], lg = LIN[g], lb = LIN[b];
  const x = (M[0][0] * lr + M[0][1] * lg + M[0][2] * lb) / WHITE[0];
  const y = (M[1][0] * lr + M[1][1] * lg + M[1][2] * lb) / WHITE[1];
  const z = (M[2][0] * lr + M[2][1] * lg + M[2][2] * lb) / WHITE[2];
  const fx = lf(x), fy = lf(y), fz = lf(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
export function uciqe(img) {
  checkInput(img);
  const n = img.width * img.height;
  const L = new Float64Array(n);
  const C = new Float64Array(n);
  const cache = new Map();
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const key = (img.data[p] << 16) | (img.data[p + 1] << 8) | img.data[p + 2];
    let v = cache.get(key);
    if (!v) { const lab = rgb8ToLabSk(img.data[p], img.data[p + 1], img.data[p + 2]); v = [lab[0], Math.sqrt(lab[1] * lab[1] + lab[2] * lab[2])]; cache.set(key, v); }
    L[i] = v[0]; C[i] = v[1];
  }
  let uc = 0;
  for (let i = 0; i < n; i++) uc += C[i];
  uc /= n;
  let vc = 0;
  for (let i = 0; i < n; i++) vc += (C[i] - uc) ** 2;
  const sc = Math.sqrt(vc / n);
  const top = roundHalfEven(0.01 * n);
  if (top < 1) throw new Error('uciqe: image too small (n rounds to 0)');
  const sl = Float64Array.from(L).sort();
  let hi = 0, lo = 0;
  for (let i = 0; i < top; i++) { hi += sl[n - 1 - i]; lo += sl[i]; }
  const conl = hi / top - lo / top;
  let us = 0;
  for (let i = 0; i < n; i++) us += C[i] === 0 || L[i] === 0 ? 0 : C[i] / L[i];
  us /= n;
  const { c1, c2, c3 } = UCIQE_COEFFS;
  return { value: c1 * sc + c2 * conl + c3 * us, sigmaC: sc, conL: conl, muS: us };
}
