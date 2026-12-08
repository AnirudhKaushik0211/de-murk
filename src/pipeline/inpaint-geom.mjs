// Geometry of the generative fill (WIDE, M9; design 10, 17, FR-41). The object-removal model (LaMa) works on one fixed 512 x 512 square. This module cuts
// that square out of the full-size photo around a mask, makes the matching mask, and later blends the model's answer back, inside the mask only, over the
// original full-size pixels. It is plain array code with no model and no DOM: the model sits in generative/ and sees only the two 512 x 512 arrays made here.
//   planWindow   which square of the photo goes to the model (about twice the mask, at least 256 px, at most the short side)
//   windowImage  that square as 512 x 512 RGB, box-averaged when it is larger than 512 and bilinear when it is smaller
//   windowMask   the mask in the same square, grown a few pixels so the model also replaces the object's edge halo
//   blendWindow  writes the model's pixels into the photo with a soft edge, and marks every pixel it changed in the provenance map (design 10, item 4)
import { UweError } from '../core/errors.mjs';
export const GEN_SIDE = 512;
export const MAX_MASK_FRACTION = 0.25; // design 17: a mask above 25 % of the photo is refused before any inference (E_MASK_TOO_LARGE)
export const MASK_GROW = 5; // pixels at 512 scale
export const FEATHER = 2; // box radius at 512 scale
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
// Bounding box and pixel count of a 0/255 mask. Returns null for an empty mask.
export function maskBounds(data, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1, count = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x] > 127) { count++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return count ? { x0, y0, x1: x1 + 1, y1: y1 + 1, count } : null;
}
// b: bounding box in full-size pixels. Returns {x, y, s}: the square to send to the model.
export function planWindow(b, W, H) {
  const need = Math.max(b.x1 - b.x0, b.y1 - b.y0);
  const limit = Math.min(W, H);
  const s = Math.round(clamp(need * 2, Math.min(256, limit), limit));
  if (need > s * 0.9) throw new UweError('E_MASK_TOO_LARGE', 'The marked area is too large for one fill. Mark a smaller area, or fill it in parts.', true);
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  return { x: clamp(Math.round(cx - s / 2), 0, W - s), y: clamp(Math.round(cy - s / 2), 0, H - s), s };
}
// The square as 512 x 512 RGB (Uint8, 3 values per pixel). full: {width, height, data RGBA}.
export function windowImage(full, win) {
  const { width: W, data } = full;
  const out = new Uint8Array(GEN_SIDE * GEN_SIDE * 3);
  const k = win.s / GEN_SIDE;
  for (let j = 0; j < GEN_SIDE; j++) {
    for (let i = 0; i < GEN_SIDE; i++) {
      let r = 0, g = 0, b = 0;
      if (k > 1) { // box average over the source footprint
        const xs = win.x + Math.floor(i * k), xe = Math.max(xs + 1, win.x + Math.floor((i + 1) * k));
        const ys = win.y + Math.floor(j * k), ye = Math.max(ys + 1, win.y + Math.floor((j + 1) * k));
        let n = 0;
        for (let y = ys; y < ye; y++) for (let x = xs; x < xe; x++) { const p = (y * W + x) * 4; r += data[p]; g += data[p + 1]; b += data[p + 2]; n++; }
        r /= n; g /= n; b /= n;
      } else { // bilinear
        const fx = clamp((i + 0.5) * k - 0.5, 0, win.s - 1), fy = clamp((j + 0.5) * k - 0.5, 0, win.s - 1);
        const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(win.s - 1, x0 + 1), y1 = Math.min(win.s - 1, y0 + 1);
        const tx = fx - x0, ty = fy - y0;
        for (let c = 0; c < 3; c++) {
          const a = data[((win.y + y0) * W + win.x + x0) * 4 + c], bb = data[((win.y + y0) * W + win.x + x1) * 4 + c], cc = data[((win.y + y1) * W + win.x + x0) * 4 + c], d = data[((win.y + y1) * W + win.x + x1) * 4 + c];
          const v = (a * (1 - tx) + bb * tx) * (1 - ty) + (cc * (1 - tx) + d * tx) * ty;
          if (c === 0) r = v; else if (c === 1) g = v; else b = v;
        }
      }
      const o = (j * GEN_SIDE + i) * 3;
      out[o] = Math.round(r); out[o + 1] = Math.round(g); out[o + 2] = Math.round(b);
    }
  }
  return out;
}
// Square max filter of radius d on a binary 0/1 array (separable).
export function growBinary(a, w, h, d) {
  if (d <= 0) return a.slice();
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    for (let x = 0; x < w; x++) if (a[y * w + x]) last = x, tmp[y * w + x] = 1; else tmp[y * w + x] = x - last <= d ? 1 : 0;
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) { if (a[y * w + x]) last = x; if (last - x <= d) tmp[y * w + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) if (tmp[y * w + x]) last = y, out[y * w + x] = 1; else out[y * w + x] = y - last <= d ? 1 : 0;
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) { if (tmp[y * w + x]) last = y; if (last - y <= d) out[y * w + x] = 1; }
  }
  return out;
}
// The mask (0/255 at proxy size mw x mh) in the model's square: 512 x 512, values 0 or 1, grown by MASK_GROW pixels.
export function windowMask(mask, mw, mh, W, H, win) {
  const m = new Uint8Array(GEN_SIDE * GEN_SIDE);
  const k = win.s / GEN_SIDE;
  for (let j = 0; j < GEN_SIDE; j++) {
    const y = win.y + Math.min(win.s - 1, Math.floor((j + 0.5) * k));
    const my = Math.min(mh - 1, Math.floor(((y + 0.5) / H) * mh));
    for (let i = 0; i < GEN_SIDE; i++) {
      const x = win.x + Math.min(win.s - 1, Math.floor((i + 0.5) * k));
      const mx = Math.min(mw - 1, Math.floor(((x + 0.5) / W) * mw));
      m[j * GEN_SIDE + i] = mask[my * mw + mx] > 127 ? 1 : 0;
    }
  }
  return growBinary(m, GEN_SIDE, GEN_SIDE, MASK_GROW);
}
// Soft alpha at 512 scale: box blur of the 0/1 mask.
function softAlpha(m) {
  const w = GEN_SIDE, r = FEATHER, n = 2 * r + 1;
  const a = new Float32Array(w * w), b = new Float32Array(w * w);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { let s = 0; for (let d = -r; d <= r; d++) s += m[y * w + clamp(x + d, 0, w - 1)]; a[y * w + x] = s / n; }
  for (let x = 0; x < w; x++) for (let y = 0; y < w; y++) { let s = 0; for (let d = -r; d <= r; d++) s += a[clamp(y + d, 0, w - 1) * w + x]; b[y * w + x] = s / n; }
  return b;
}
// Writes the model's answer into `full` (RGBA, in place) inside the grown mask with a soft edge. out: 512 x 512 RGB Uint8 from the model. m: windowMask result.
// gen: Uint8Array(W * H) provenance map, set to 1 for every pixel whose alpha is at least one half. Returns {changed, newlyGenerated}.
export function blendWindow(full, win, out, m, gen) {
  const { width: W, data } = full;
  const alpha = softAlpha(m);
  const k = GEN_SIDE / win.s;
  let changed = 0, fresh = 0;
  for (let y = 0; y < win.s; y++) {
    const v = clamp((y + 0.5) * k - 0.5, 0, GEN_SIDE - 1), y0 = Math.floor(v), y1 = Math.min(GEN_SIDE - 1, y0 + 1), ty = v - y0;
    for (let x = 0; x < win.s; x++) {
      const u = clamp((x + 0.5) * k - 0.5, 0, GEN_SIDE - 1), x0 = Math.floor(u), x1 = Math.min(GEN_SIDE - 1, x0 + 1), tx = u - x0;
      const a = (alpha[y0 * GEN_SIDE + x0] * (1 - tx) + alpha[y0 * GEN_SIDE + x1] * tx) * (1 - ty) + (alpha[y1 * GEN_SIDE + x0] * (1 - tx) + alpha[y1 * GEN_SIDE + x1] * tx) * ty;
      if (a < 0.004) continue;
      const p = ((win.y + y) * W + win.x + x) * 4;
      for (let c = 0; c < 3; c++) {
        const s00 = out[(y0 * GEN_SIDE + x0) * 3 + c], s01 = out[(y0 * GEN_SIDE + x1) * 3 + c], s10 = out[(y1 * GEN_SIDE + x0) * 3 + c], s11 = out[(y1 * GEN_SIDE + x1) * 3 + c];
        const g = (s00 * (1 - tx) + s01 * tx) * (1 - ty) + (s10 * (1 - tx) + s11 * tx) * ty;
        data[p + c] = Math.round(data[p + c] * (1 - a) + g * a);
      }
      changed++;
      if (a >= 0.5) { const gi = (win.y + y) * W + win.x + x; if (!gen[gi]) { gen[gi] = 1; fresh++; } }
    }
  }
  return { changed, newlyGenerated: fresh };
}
// The provenance map (full size, 0 or 1) at another size, nearest neighbour. Used for the hatched preview and the change report.
export function provenanceAt(gen, W, H, pw, ph) {
  const out = new Uint8Array(pw * ph);
  for (let y = 0; y < ph; y++) { const sy = Math.min(H - 1, Math.floor(((y + 0.5) / ph) * H)); for (let x = 0; x < pw; x++) out[y * pw + x] = gen[sy * W + Math.min(W - 1, Math.floor(((x + 0.5) / pw) * W))]; }
  return out;
}
