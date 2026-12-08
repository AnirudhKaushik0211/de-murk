// SSIM (eval-plan 6): mean SSIM on luminance Y (Rec. 709 weights on the 8-bit sRGB codes, no linearisation), 11 x 11 Gaussian window with sigma 1.5,
// K1 = 0.01, K2 = 0.03, data range 255. Only window positions fully inside the image are used ("valid" region, as in Wang et al. 2004).
import { checkInput, sameSize } from './common.mjs';
export const SSIM = Object.freeze({ window: 11, sigma: 1.5, k1: 0.01, k2: 0.03, range: 255 });
export function luminance(img) {
  const n = img.width * img.height;
  const y = new Float64Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) y[i] = 0.2126 * img.data[p] + 0.7152 * img.data[p + 1] + 0.0722 * img.data[p + 2];
  return y;
}
export function gaussianKernel(size = SSIM.window, sigma = SSIM.sigma) {
  const k = new Float64Array(size);
  const c = (size - 1) / 2;
  let s = 0;
  for (let i = 0; i < size; i++) { k[i] = Math.exp(-((i - c) ** 2) / (2 * sigma * sigma)); s += k[i]; }
  for (let i = 0; i < size; i++) k[i] /= s;
  return k;
}
// Separable valid-region Gaussian filter of a w x h plane. Output is (w - size + 1) x (h - size + 1).
function filterValid(src, w, h, k) {
  const s = k.length;
  const ow = w - s + 1, oh = h - s + 1;
  const tmp = new Float64Array(ow * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < ow; x++) {
    let acc = 0;
    for (let j = 0; j < s; j++) acc += src[y * w + x + j] * k[j];
    tmp[y * ow + x] = acc;
  }
  const out = new Float64Array(ow * oh);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    let acc = 0;
    for (let j = 0; j < s; j++) acc += tmp[(y + j) * ow + x] * k[j];
    out[y * ow + x] = acc;
  }
  return out;
}
export function ssimPlanes(x, y, w, h) {
  const { window: win, k1, k2, range } = SSIM;
  if (w < win || h < win) throw new Error(`ssim: image smaller than the ${win} px window`);
  const k = gaussianKernel();
  const xx = new Float64Array(w * h), yy = new Float64Array(w * h), xy = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) { xx[i] = x[i] * x[i]; yy[i] = y[i] * y[i]; xy[i] = x[i] * y[i]; }
  const mx = filterValid(x, w, h, k), my = filterValid(y, w, h, k);
  const sxx = filterValid(xx, w, h, k), syy = filterValid(yy, w, h, k), sxy = filterValid(xy, w, h, k);
  const c1 = (k1 * range) ** 2, c2 = (k2 * range) ** 2;
  let total = 0;
  const n = mx.length;
  for (let i = 0; i < n; i++) {
    const vx = sxx[i] - mx[i] * mx[i], vy = syy[i] - my[i] * my[i], cxy = sxy[i] - mx[i] * my[i];
    total += ((2 * mx[i] * my[i] + c1) * (2 * cxy + c2)) / ((mx[i] * mx[i] + my[i] * my[i] + c1) * (vx + vy + c2));
  }
  return total / n;
}
export function ssim(a, b) {
  checkInput(a); checkInput(b);
  if (!sameSize(a, b)) throw new Error('ssim: size mismatch');
  return ssimPlanes(luminance(a), luminance(b), a.width, a.height);
}
