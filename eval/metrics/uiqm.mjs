// UIQM (Panetta, Gao and Agaian 2016), a port of the definitions in the pinned reference implementation (eval-plan 6.1):
// xueleichen/PSNR-SSIM-UCIQE-UIQM-Python, commit a5913356e54db4ace17cbc1398348d14726e21b0, nevaluate.py (MIT). See UCIQE-UIQM-NOTES.md for the
// places where the plan text and the pinned code differ and the choice made here.
// UIQM = 0.0282 UICM + 0.2953 UISM + 3.5753 UIConM, on 8-bit RGB values 0..255.
import { checkInput } from './common.mjs';
import { roundHalfEven } from './common.mjs';
export const UIQM_COEFFS = Object.freeze({ p1: 0.0282, p2: 0.2953, p3: 3.5753 });
export const BLOCK = 8;
export const PLIP_GAMMA = 1026;
// UICM: alpha-trimmed (10 % each side) statistics of RG = R - G and YB = (R + G) / 2 - B (signed values; see the notes file).
export function uicm(img) {
  const n = img.width * img.height;
  const rg = new Float64Array(n), yb = new Float64Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) { rg[i] = img.data[p] - img.data[p + 1]; yb[i] = (img.data[p] + img.data[p + 1]) / 2 - img.data[p + 2]; }
  rg.sort(); yb.sort();
  const t = Math.floor(0.1 * n);
  const stats = (v) => {
    const m = n - 2 * t;
    let s = 0;
    for (let i = t; i < n - t; i++) s += v[i];
    const mu = s / m;
    let q = 0;
    for (let i = t; i < n - t; i++) q += (v[i] - mu) ** 2;
    return { mu, s2: q / m };
  };
  const a = stats(rg), b = stats(yb);
  return -0.0268 * Math.sqrt(a.mu * a.mu + b.mu * b.mu) + 0.1586 * Math.sqrt(a.s2 + b.s2);
}
// Sobel edge magnitude as scikit-image filters.sobel: the channel is scaled to 0..1, kernels are normalised (divided by 4), the magnitude is divided by
// sqrt(2) and borders use reflection (the edge pixel is repeated).
export function sobel01(chan, w, h) {
  const out = new Float64Array(w * h);
  const at = (x, y) => chan[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))] / 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const gx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)) / 4;
    const gy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)) / 4;
    out[y * w + x] = Math.sqrt(gx * gx + gy * gy) / Math.SQRT2;
  }
  return out;
}
function blocks(w, h) {
  const nx = Math.ceil(h / BLOCK), ny = Math.ceil(w / BLOCK);
  return { nx, ny };
}
// EME over non-overlapping 8 x 8 blocks (edge blocks are the remainder); a block max or min of 0 is replaced by 1.
export function eme(plane, w, h) {
  const { nx, ny } = blocks(w, h);
  const wt = 2 / (nx * ny);
  let s = 0;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    let mn = Infinity, mx = -Infinity;
    for (let y = i * BLOCK; y < Math.min(h, (i + 1) * BLOCK); y++) for (let x = j * BLOCK; x < Math.min(w, (j + 1) * BLOCK); x++) {
      const v = plane[y * w + x];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    if (mn === 0) mn = 1;
    if (mx === 0) mx = 1;
    s += wt * Math.log(mx / mn);
  }
  return s;
}
export function uism(img) {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const weights = [0.299, 0.587, 0.114];
  let total = 0;
  for (let c = 0; c < 3; c++) {
    const chan = new Float64Array(n);
    for (let i = 0; i < n; i++) chan[i] = data[4 * i + c];
    const s = sobel01(chan, w, h);
    const e = new Float64Array(n);
    for (let i = 0; i < n; i++) e[i] = Math.min(255, roundHalfEven(chan[i] * s[i]));
    total += weights[c] * eme(e, w, h);
  }
  return total;
}
export const plipsum = (i, j, g = PLIP_GAMMA) => i + j - (i * j) / g;
export const plipsub = (i, j, g = PLIP_GAMMA) => (g * (i - j)) / (g - j);
export const plipmult = (c, j, g = PLIP_GAMMA) => g - g * (1 - j / g) ** c;
// UIConM on a grey plane with values 0..255, 8 x 8 blocks, PLIP operators with gamma 1026.
export function uiconm(grey, w, h) {
  const { nx, ny } = blocks(w, h);
  const wt = 1 / (nx * ny);
  let s = 0;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    let mn = Infinity, mx = -Infinity;
    for (let y = i * BLOCK; y < Math.min(h, (i + 1) * BLOCK); y++) for (let x = j * BLOCK; x < Math.min(w, (j + 1) * BLOCK); x++) {
      const v = grey[y * w + x];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    const m = plipsub(mx, mn) / plipsum(mx, mn);
    if (m !== 0 && Number.isFinite(m)) s += m * Math.log(m);
  }
  return plipmult(wt, s);
}
// Grey plane 0..255 from the luma weights of scikit-image rgb2gray (0.2125, 0.7154, 0.0721).
export function greyPlane(img) {
  const n = img.width * img.height;
  const g = new Float64Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) g[i] = 0.2125 * img.data[p] + 0.7154 * img.data[p + 1] + 0.0721 * img.data[p + 2];
  return g;
}
export function uiqm(img) {
  checkInput(img);
  const a = uicm(img);
  const b = uism(img);
  const c = uiconm(greyPlane(img), img.width, img.height);
  const { p1, p2, p3 } = UIQM_COEFFS;
  return { value: p1 * a + p2 * b + p3 * c, uicm: a, uism: b, uiconm: c };
}
