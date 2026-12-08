// Masks (design 9.1): a mask is a Uint8 map 0..255 at the proxy resolution of the open photo. Masks only gate where a deterministic edit applies;
// they never carry colour. Manual tools: brush, rectangle, ellipse, invert, grow, shrink, clear. The rough water heuristic is an estimate from the
// image statistics. Feathering is applied when a render is planned, so editing a mask never destroys its hard edge.
// Everything here is plain arrays, so the main thread (editing and overlay) and the worker (rendering) use the same code, and Node tests can run it.
import { SRGB_TO_LINEAR, linearToLab, hueDegrees, hueDifference } from '../core/colour.mjs';
import { UweError } from '../core/errors.mjs';
import { normaliseText, MAX_REGIONS } from '../core/schema.mjs';
import { downscale } from './proxy.mjs';
export const MAX_MASKS = MAX_REGIONS;
export const MASK_HISTORY_LIMIT = 30;
export const FEATHER_REFERENCE_SIDE = 1600; // feather values are pixels on a 1600 px long side and scale with the mask size
const LABEL = /^[\p{L}\p{N} \-]{1,40}$/u;
export const MASK_SOURCES = Object.freeze(['manual', 'heuristic-water', 'clipseg']);
export function makeMaskData(w, h, fill = 0) { const d = new Uint8Array(w * h); if (fill) d.fill(fill); return d; }
export function checkLabel(label) {
  const t = normaliseText(label);
  if (!LABEL.test(t)) throw new UweError('E_MASK', 'A mask name needs 1 to 40 letters, digits, spaces or hyphens.');
  return t;
}
// ---- drawing primitives (value 255 adds, 0 erases) ----
export function fillRect(data, w, h, x0, y0, x1, y1, add = true) {
  const a = Math.max(0, Math.floor(Math.min(x0, x1))), b = Math.min(w, Math.ceil(Math.max(x0, x1)));
  const c = Math.max(0, Math.floor(Math.min(y0, y1))), e = Math.min(h, Math.ceil(Math.max(y0, y1)));
  for (let y = c; y < e; y++) data.fill(add ? 255 : 0, y * w + a, y * w + Math.max(a, b));
}
export function fillEllipse(data, w, h, cx, cy, rx, ry, add = true) {
  if (rx <= 0 || ry <= 0) return;
  const y0 = Math.max(0, Math.floor(cy - ry)), y1 = Math.min(h - 1, Math.ceil(cy + ry));
  for (let y = y0; y <= y1; y++) {
    const dy = (y + 0.5 - cy) / ry;
    const k = 1 - dy * dy;
    if (k < 0) continue;
    const half = rx * Math.sqrt(k);
    const a = Math.max(0, Math.ceil(cx - half - 0.5)), b = Math.min(w - 1, Math.floor(cx + half - 0.5));
    if (b >= a) data.fill(add ? 255 : 0, y * w + a, y * w + b + 1);
  }
}
// Shapes are stored as fractions of the mask size so they do not depend on the resolution: {kind:'rect'|'ellipse', cx, cy, w, h} (centre and size).
export function applyShape(data, mw, mh, shape, add = true) {
  const cx = shape.cx * mw, cy = shape.cy * mh, hw = (shape.w * mw) / 2, hh = (shape.h * mh) / 2;
  if (shape.kind === 'ellipse') fillEllipse(data, mw, mh, cx, cy, hw, hh, add);
  else fillRect(data, mw, mh, cx - hw, cy - hh, cx + hw, cy + hh, add);
}
// One brush dab: full strength inside radius*hardness, linear falloff to the edge.
function dab(data, w, h, cx, cy, r, hardness, add) {
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(h - 1, Math.ceil(cy + r));
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(w - 1, Math.ceil(cx + r));
  const inner = r * Math.min(0.999, Math.max(0, hardness));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    if (d > r) continue;
    const a = d <= inner ? 1 : 1 - (d - inner) / (r - inner);
    const i = y * w + x;
    if (add) { const v = Math.round(255 * a); if (v > data[i]) data[i] = v; } else data[i] = Math.round(data[i] * (1 - a));
  }
}
// points: [{x, y}] in mask pixels. Dabs are spaced a quarter radius apart along each segment.
export function brushStroke(data, w, h, points, radius, hardness = 0.5, add = true) {
  const r = Math.max(0.5, radius);
  const step = Math.max(0.5, r / 4);
  if (points.length === 1) { dab(data, w, h, points[0].x, points[0].y, r, hardness, add); return; }
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 0; k <= n; k++) dab(data, w, h, a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n, r, hardness, add);
  }
}
export function invertMask(data) { for (let i = 0; i < data.length; i++) data[i] = 255 - data[i]; }
// Separable running extreme over a (2n+1) window: max grows the mask, min shrinks it.
function extreme(data, w, h, n, isMax) {
  const tmp = new Uint8Array(data.length);
  const pass = (src, dst, len, lines, stride, lineStride) => {
    for (let l = 0; l < lines; l++) {
      const base = l * lineStride;
      for (let i = 0; i < len; i++) {
        const a = Math.max(0, i - n), b = Math.min(len - 1, i + n);
        let m = isMax ? 0 : 255;
        for (let j = a; j <= b; j++) { const v = src[base + j * stride]; if (isMax ? v > m : v < m) m = v; }
        dst[base + i * stride] = m;
      }
    }
  };
  pass(data, tmp, w, h, 1, w);
  pass(tmp, data, h, w, w, 1);
}
export function growMask(data, w, h, n) { if (n > 0) extreme(data, w, h, Math.min(64, Math.round(n)), true); }
export function shrinkMask(data, w, h, n) { if (n > 0) extreme(data, w, h, Math.min(64, Math.round(n)), false); }
// ---- feathering and sampling (used when a render is planned) ----
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const k = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    const b = y * w;
    for (let i = -r; i <= r; i++) s += src[b + Math.min(w - 1, Math.max(0, i))];
    for (let x = 0; x < w; x++) {
      tmp[b + x] = s / k;
      s += src[b + Math.min(w - 1, x + r + 1)] - src[b + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += tmp[Math.min(h - 1, Math.max(0, i)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / k;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}
// Returns a Float32Array 0..1. feather is in pixels on a 1600 px long side; two box passes approximate a smooth falloff of that width.
export function featherMask(data, w, h, feather) {
  let f = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) f[i] = data[i] / 255;
  const r = Math.round((feather * Math.max(w, h)) / FEATHER_REFERENCE_SIDE / 2);
  if (r >= 1) { f = boxBlur(f, w, h, r); f = boxBlur(f, w, h, Math.max(1, Math.round(r / 2))); }
  return f;
}
// Bilinear sample of a w x h map at the centre of pixel (x, y) of a W x H image.
export function sampleAt(f, w, h, x, y, W, H) {
  const fx = Math.min(w - 1, Math.max(0, ((x + 0.5) / W) * w - 0.5));
  const fy = Math.min(h - 1, Math.max(0, ((y + 0.5) / H) * h - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const ax = fx - x0, ay = fy - y0;
  return (f[y0 * w + x0] * (1 - ax) + f[y0 * w + x1] * ax) * (1 - ay) + (f[y1 * w + x0] * (1 - ax) + f[y1 * w + x1] * ax) * ay;
}
export function maskCoverage(data) { let s = 0; for (let i = 0; i < data.length; i++) s += data[i]; return s / (255 * data.length); }
// ---- rough water heuristic (design 9.1), labelled "estimated, rough" in the UI ----
// Candidate pixels are those whose Lab hue is within 35 degrees of the estimated cast hue (and that carry some colour). Seeds are the candidates whose
// local lightness gradient is under the 40th percentile of the candidates' gradients. After a morphological open, the candidate areas that contain
// seeds are kept, and the largest of them that touches the frame edge wins; a small box blur softens the border. The design also names a guided filter,
// which is not part of LITE (docs/DECISIONS.md B1-04), so a plain blur is used (B2-03: seeds then region growing, instead of a hard gradient cut).
const WATER_WORK_SIDE = 400;
export function estimateWaterMask(proxy, castHueDeg, { hueTolerance = 35, minChroma = 3 } = {}) {
  const small = downscale(proxy, WATER_WORK_SIDE);
  const { width: w, height: h, data } = small;
  const n = w * h;
  const L = new Float32Array(n);
  const ok = new Uint8Array(n);
  const lab = [0, 0, 0];
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    linearToLab(SRGB_TO_LINEAR[data[p]], SRGB_TO_LINEAR[data[p + 1]], SRGB_TO_LINEAR[data[p + 2]], lab);
    L[i] = lab[0];
    if (Math.hypot(lab[1], lab[2]) >= minChroma && hueDifference(hueDegrees(lab[1], lab[2]), castHueDeg) <= hueTolerance) ok[i] = 1;
  }
  const grad = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const xa = Math.max(0, x - 1), xb = Math.min(w - 1, x + 1), ya = Math.max(0, y - 1), yb = Math.min(h - 1, y + 1);
    grad[y * w + x] = Math.hypot(L[y * w + xb] - L[y * w + xa], L[yb * w + x] - L[ya * w + x]);
  }
  const cand = [];
  for (let i = 0; i < n; i++) if (ok[i]) cand.push(grad[i]);
  const sorted = Float32Array.from(cand).sort();
  const thr = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(0.4 * sorted.length))] : 0;
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = ok[i] ? 255 : 0;
  shrinkMask(m, w, h, 2);
  growMask(m, w, h, 2);
  // connected components (4 neighbours) of the opened candidate map; keep the largest one that has a seed in it and touches the frame edge
  const label = new Int32Array(n);
  const comps = [];
  const stack = [];
  for (let s = 0; s < n; s++) {
    if (m[s] < 128 || label[s]) continue;
    const id = comps.length + 1;
    let area = 0, edge = false, seeds = 0;
    stack.push(s); label[s] = id;
    while (stack.length) {
      const i = stack.pop();
      area++;
      if (grad[i] <= thr) seeds++;
      const x = i % w, y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      if (x > 0 && m[i - 1] >= 128 && !label[i - 1]) { label[i - 1] = id; stack.push(i - 1); }
      if (x < w - 1 && m[i + 1] >= 128 && !label[i + 1]) { label[i + 1] = id; stack.push(i + 1); }
      if (y > 0 && m[i - w] >= 128 && !label[i - w]) { label[i - w] = id; stack.push(i - w); }
      if (y < h - 1 && m[i + w] >= 128 && !label[i + w]) { label[i + w] = id; stack.push(i + w); }
    }
    comps.push({ id, area, edge, seeds });
  }
  const best = comps.filter((c) => c.edge && c.seeds > 0).sort((a, b) => b.area - a.area)[0];
  const f = new Float32Array(n);
  if (best) for (let i = 0; i < n; i++) f[i] = label[i] === best.id ? 1 : 0;
  const soft = boxBlur(f, w, h, 3);
  // upsample to the proxy size
  const out = new Uint8Array(proxy.width * proxy.height);
  for (let y = 0; y < proxy.height; y++) for (let x = 0; x < proxy.width; x++) out[y * proxy.width + x] = Math.round(255 * sampleAt(soft, w, h, x, y, proxy.width, proxy.height));
  return { data: out, width: proxy.width, height: proxy.height, found: !!best, coverage: maskCoverage(out) };
}
// ---- the mask store: list, labels, sources, per-edit history (each stroke or shape is one entry) ----
export class MaskStore {
  constructor(w, h) {
    this.w = w; this.h = h;
    this.masks = new Map();
    this.counter = 0;
    this.undoStack = [];
    this.redoStack = [];
  }
  list() { return [...this.masks.values()]; }
  get(id) { return this.masks.get(id) || null; }
  byLabel(label) {
    const t = normaliseText(label).toLowerCase();
    return this.list().find((m) => m.label.toLowerCase() === t) || null;
  }
  create({ label, source = 'manual', data = null, id = null }) {
    if (this.masks.size >= MAX_MASKS) throw new UweError('E_LIMIT', `At most ${MAX_MASKS} masks are kept.`);
    const name = checkLabel(label);
    if (this.byLabel(name)) throw new UweError('E_MASK', `A mask named "${name}" already exists.`);
    if (!MASK_SOURCES.includes(source)) throw new UweError('E_MASK', 'Unknown mask source.');
    const mid = id || `m${++this.counter}`;
    const m = { id: mid, label: name, source, w: this.w, h: this.h, data: data || makeMaskData(this.w, this.h), version: 1, pending: false };
    this.masks.set(mid, m);
    return m;
  }
  rename(id, label) {
    const m = this.mustGet(id);
    const name = checkLabel(label);
    const other = this.byLabel(name);
    if (other && other.id !== id) throw new UweError('E_MASK', `A mask named "${name}" already exists.`);
    m.label = name;
    return m;
  }
  mustGet(id) { const m = this.masks.get(id); if (!m) throw new UweError('E_MASK', 'That mask does not exist.'); return m; }
  // Runs fn(data, w, h) on the mask data as one history entry.
  edit(id, fn) {
    const m = this.mustGet(id);
    this.undoStack.push({ id, before: m.data.slice() });
    if (this.undoStack.length > MASK_HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack.length = 0;
    fn(m.data, m.w, m.h);
    m.version++;
    return m;
  }
  // For a brush stroke: takes the undo snapshot now, lets the caller change m.data in place while the pointer moves, and touch() ends it.
  beginEdit(id) {
    const m = this.mustGet(id);
    this.undoStack.push({ id, before: m.data.slice() });
    if (this.undoStack.length > MASK_HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack.length = 0;
    return m;
  }
  touch(id) { const m = this.mustGet(id); m.version++; return m; }
  remove(id) { this.masks.delete(id); this.undoStack = this.undoStack.filter((e) => e.id !== id); this.redoStack = this.redoStack.filter((e) => e.id !== id); }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  undo() {
    const e = this.undoStack.pop();
    if (!e) return null;
    const m = this.masks.get(e.id);
    if (!m) return null;
    this.redoStack.push({ id: e.id, before: m.data.slice() });
    m.data.set(e.before); m.version++;
    return m;
  }
  redo() {
    const e = this.redoStack.pop();
    if (!e) return null;
    const m = this.masks.get(e.id);
    if (!m) return null;
    this.undoStack.push({ id: e.id, before: m.data.slice() });
    m.data.set(e.before); m.version++;
    return m;
  }
}
