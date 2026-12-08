import './lockdown.mjs';
// Pipeline worker (design 6.1): decode, analyse, render previews, tiled export, masks, change report, looks and sets. All pixel work happens here,
// off the main thread.
// Protocol: request {id, type, payload}; response {id, ok:true, result} or {id, ok:false, error:{code, message, recoverable}}; progress {id, type:'progress', done, total}.
// The lockdown message {type:'uwe-blocked'} can also arrive on this channel and is handled by the page.
import { UweError } from '../core/errors.mjs';
import { downscale, flattenAlphaOnWhite } from '../pipeline/proxy.mjs';
import { analyse, autoCorrectState, labStats, colourMatchFromStats, ANALYSIS_SIDE } from '../pipeline/analyse.mjs';
import { depthEstimate, describeDepth } from '../pipeline/depth.mjs';
import { renderImage } from '../pipeline/render.mjs';
import { renderTiled, TILE_SIZE } from '../pipeline/tiles.mjs';
import { validateEditState, validateLook, cloneState } from '../core/schema.mjs';
import { estimateWaterMask } from '../pipeline/masks.mjs';
import { computeReport } from '../pipeline/report.mjs';
import { createLook, targetFromResult, fitLook, setConsistency } from '../pipeline/looks.mjs';
import { maskBounds, planWindow, windowImage, windowMask, blendWindow, provenanceAt, MAX_MASK_FRACTION } from '../pipeline/inpaint-geom.mjs';
export const PREVIEW_SIDE = 1600;
export const DRAG_SIDE = 800; // smaller preview used while a slider is being dragged (design 6.3 mitigation)
export const SET_SIDE = 800; // photos of a set are analysed at this size; the encoded file is kept so a photo can be opened in the editor
export const SET_LIMIT = 60;
const THUMB_SIDE = 160;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_PIXELS = 64e6;
const MAX_SIDE = 16384;
let current = null; // {name, full, proxy, drag, analysis, gen?: {orig (the photo as opened), map (Uint8 W*H, 1 = generated), regions}}
const masks = new Map(); // id -> {w, h, data, version}: copies of the page's masks, used for region renders
let setItems = []; // {name, buffer, proxy, analysis}
function sniff(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  return null;
}
async function decode(buffer) {
  if (!buffer || buffer.byteLength === 0) throw new UweError('E_TYPE', "That isn't a JPEG or PNG.");
  if (buffer.byteLength > MAX_FILE_BYTES) throw new UweError('E_SIZE', 'That file is over the 100 MB limit.');
  const type = sniff(new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength)));
  if (!type) throw new UweError('E_TYPE', "That isn't a JPEG or PNG.");
  let bitmap;
  try {
    bitmap = await createImageBitmap(new Blob([buffer], { type }), { imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'default' });
  } catch (e) {
    throw new UweError('E_DECODE', "This image can't be read.");
  }
  const { width, height } = bitmap;
  if (width * height > MAX_PIXELS || width > MAX_SIDE || height > MAX_SIDE) {
    bitmap.close();
    throw new UweError('E_SIZE', 'That image is over the limit of 64 megapixels.');
  }
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const px = ctx.getImageData(0, 0, width, height);
  const hadAlpha = flattenAlphaOnWhite(px.data);
  return { full: { width, height, data: px.data }, hadAlpha };
}
async function load({ buffer, name }) {
  const t0 = performance.now();
  const { full, hadAlpha } = await decode(buffer);
  const { width, height } = full;
  const t1 = performance.now();
  const proxy = downscale(full, PREVIEW_SIDE);
  const analysis = analyse(proxy);
  const t2 = performance.now();
  masks.clear();
  current = { name, full, proxy, drag: downscale(proxy, DRAG_SIDE), analysis };
  const copy = proxy.data.slice();
  return {
    result: {
      width, height, proxyWidth: proxy.width, proxyHeight: proxy.height, buffer: copy.buffer,
      estimate: analysis.estimate, hadAlpha, decodeMs: t1 - t0, analyseMs: t2 - t1, tileSize: TILE_SIZE,
    },
    transfer: [copy.buffer],
  };
}
function need() {
  if (!current) throw new UweError('E_STATE', 'Open a photo first.');
  return current;
}
function checkState(state) {
  const v = validateEditState(state);
  if (!v.ok) throw new UweError('E_SCHEMA', `invalid edit state: ${v.errors[0].path} ${v.errors[0].message}`, false);
  return state;
}
function render({ state, drag }) {
  const c = need();
  const t0 = performance.now();
  const out = renderImage(drag ? c.drag : c.proxy, checkState(state), c.analysis, null, masks);
  const ms = performance.now() - t0;
  return { result: { width: out.width, height: out.height, buffer: out.data.buffer, ms, clipped: out.clipped }, transfer: [out.data.buffer] };
}
function autocorrect() {
  const c = need();
  const t0 = performance.now();
  const state = autoCorrectState(c.analysis);
  return { result: { state, ms: performance.now() - t0 } };
}
async function exportImage({ state, format, quality }, id) {
  const c = need();
  checkState(state);
  const t0 = performance.now();
  const out = renderTiled(c.full, state, c.analysis, { masks, onTile: (done, total) => self.postMessage({ id, type: 'progress', done, total }) });
  const t1 = performance.now();
  const canvas = new OffscreenCanvas(out.width, out.height);
  const ctx = canvas.getContext('2d');
  ctx.putImageData(new ImageData(out.data, out.width, out.height), 0, 0);
  const mime = format === 'png' ? 'image/png' : 'image/jpeg';
  let blob;
  try {
    blob = await canvas.convertToBlob(mime === 'image/jpeg' ? { type: mime, quality: Math.min(1, Math.max(0.1, quality || 0.92)) } : { type: mime });
  } catch (e) {
    throw new UweError('E_EXPORT', 'The photo could not be encoded. Try PNG or a smaller size.');
  }
  const buffer = await blob.arrayBuffer();
  return { result: { buffer, mime, width: out.width, height: out.height, tiles: out.tiles, renderMs: t1 - t0, encodeMs: performance.now() - t1, clipped: out.clipped }, transfer: [buffer] };
}
function release() { current = null; masks.clear(); setItems = []; return { result: {} }; }
// ---- masks (M4): the page owns them and sends a copy whenever one changes ----
function setMask({ id, w, h, version, buffer }) {
  const c = need();
  if (typeof id !== 'string' || !/^[a-z0-9-]{1,32}$/.test(id)) throw new UweError('E_MASK', 'Bad mask id.');
  const data = new Uint8Array(buffer);
  if (!(w === c.proxy.width && h === c.proxy.height && data.length === w * h)) throw new UweError('E_MASK', 'The mask does not fit the open photo.');
  masks.set(id, { w, h, data, version });
  return { result: {} };
}
function dropMask({ id }) { masks.delete(id); return { result: {} }; }
function estimateWater() {
  const c = need();
  const t0 = performance.now();
  const r = estimateWaterMask(c.proxy, c.analysis.estimate.castHueDeg);
  return { result: { width: r.width, height: r.height, found: r.found, coverage: r.coverage, buffer: r.data.buffer, ms: performance.now() - t0 }, transfer: [r.data.buffer] };
}
// ---- change report (M4) ----
function report({ state, name, maskIds }) {
  const c = need();
  checkState(state);
  const p1 = renderImage(c.proxy, state, c.analysis, null, masks);
  const ms = (maskIds || []).map(({ id, label }) => { const m = masks.get(id); return m ? { label, data: m.data, w: m.w, h: m.h } : null; }).filter(Boolean);
  const t0 = performance.now();
  const rep = computeReport({ p0: c.proxy, p1, provenance: genProvenance(c, p1), generated: c.gen ? c.gen.regions : [], state, estimate: c.analysis.estimate, depth: c.analysis.depth || null, masks: ms, name: name || c.name, fullWidth: c.full.width, fullHeight: c.full.height });
  return { result: { report: rep, ms: performance.now() - t0 } };
}
// ---- generative fill (M9, FR-41, design 10): the page asks for a square and its mask, the object-removal worker fills it, the page sends the answer back ----
function genProvenance(c, p1) { return c.gen ? provenanceAt(c.gen.map, c.full.width, c.full.height, p1.width, p1.height) : p1.provenance; }
function genState() {
  const c = need();
  if (!c.gen) return { generatedFraction: 0, regions: [] };
  let n = 0;
  for (let i = 0; i < c.gen.map.length; i++) n += c.gen.map[i];
  return { generatedFraction: n / c.gen.map.length, regions: c.gen.regions };
}
function genPrepare({ maskId }) {
  const c = need();
  const m = masks.get(maskId);
  if (!m) throw new UweError('E_MASK', 'The mask is not known to the worker.');
  const b = maskBounds(m.data, m.w, m.h);
  if (!b) throw new UweError('E_MASK_EMPTY', 'The mask is empty. Mark the object you want removed first.', true);
  if (b.count / (m.w * m.h) > MAX_MASK_FRACTION) throw new UweError('E_MASK_TOO_LARGE', 'The marked area is more than a quarter of the photo. Mark a smaller area.', true);
  const sx = c.full.width / m.w, sy = c.full.height / m.h;
  const win = planWindow({ x0: Math.floor(b.x0 * sx), y0: Math.floor(b.y0 * sy), x1: Math.ceil(b.x1 * sx), y1: Math.ceil(b.y1 * sy) }, c.full.width, c.full.height);
  const rgb = windowImage(c.full, win);
  const mask = windowMask(m.data, m.w, m.h, c.full.width, c.full.height, win);
  return { result: { win, rgb, mask, coverage: b.count / (m.w * m.h) }, transfer: [rgb.buffer, mask.buffer] };
}
function genApply({ maskId, win, rgb, mask }) {
  const c = need();
  if (!(rgb && rgb.length === 512 * 512 * 3 && mask && mask.length === 512 * 512)) throw new UweError('E_GENERATIVE', 'The fill has the wrong size.');
  const W = c.full.width, H = c.full.height;
  if (!c.gen) c.gen = { orig: { width: W, height: H, data: new Uint8ClampedArray(c.full.data) }, map: new Uint8Array(W * H), regions: [] };
  const r = blendWindow(c.full, win, rgb, mask, c.gen.map);
  c.gen.regions.push({ x: win.x, y: win.y, width: win.s, height: win.s, areaPercent: (r.newlyGenerated / (W * H)) * 100 });
  c.proxy = downscale(c.full, PREVIEW_SIDE);
  c.drag = downscale(c.proxy, DRAG_SIDE);
  const st = genState();
  const copy = c.proxy.data.slice();
  const prov = provenanceAt(c.gen.map, W, H, c.proxy.width, c.proxy.height);
  return { result: { ...st, changed: r.changed, newlyGenerated: r.newlyGenerated, proxyWidth: c.proxy.width, proxyHeight: c.proxy.height, buffer: copy.buffer, provenance: prov.buffer }, transfer: [copy.buffer, prov.buffer] };
}
function genReset() {
  const c = need();
  if (c.gen) { c.full = c.gen.orig; c.proxy = downscale(c.full, PREVIEW_SIDE); c.drag = downscale(c.proxy, DRAG_SIDE); c.gen = null; }
  const copy = c.proxy.data.slice();
  return { result: { generatedFraction: 0, regions: [], proxyWidth: c.proxy.width, proxyHeight: c.proxy.height, buffer: copy.buffer }, transfer: [copy.buffer] };
}
// ---- depth (M8, FR-33): the page sends the depth map the on-device model produced; the fit and the transmission maps are computed here with fixed arithmetic ----
function setDepth({ width, height, buffer }) {
  const c = need();
  if (!(width > 1 && height > 1) || !buffer || buffer.byteLength !== width * height * 4) throw new UweError('E_DEPTH', 'The depth map does not have the stated size.');
  const t0 = performance.now();
  const fit = depthEstimate(downscale(c.proxy, ANALYSIS_SIDE), { width, height, data: new Float32Array(buffer) }, c.analysis.background);
  c.analysis.depth = fit;
  const d = describeDepth(fit);
  return { result: { used: fit.used, reason: fit.reason, beta: fit.beta || null, k: fit.k || null, z0: fit.z0 || null, r2: fit.r2 === undefined ? null : fit.r2, patches: fit.patches || 0, text: d.text, ms: performance.now() - t0 } };
}
function clearDepth() { const c = need(); delete c.analysis.depth; return { result: {} }; }
// ---- reference matching (M5) ----
async function matchReference({ buffer, state, strength }) {
  const c = need();
  checkState(state);
  const { full } = await decode(buffer);
  const refImg = downscale(full, 512);
  const ref = labStats(refImg);
  const base = cloneState(state);
  base.global.colour_match = null;
  base.regions = [];
  const own = renderImage(downscale(c.proxy, 512), base, c.analysis);
  const img = labStats(own);
  return { result: { colour_match: colourMatchFromStats(img, ref, strength), image: img, reference: ref, refWidth: full.width, refHeight: full.height } };
}
// ---- looks (M5) ----
function lookFromImage({ name, mode, state }) {
  const c = need();
  checkState(state);
  const base = cloneState(state);
  base.regions = [];
  base.use_depth = false; // a look stores no depth: the switch belongs to one photo
  const res = renderImage(downscale(c.proxy, 512), base, c.analysis);
  const target = targetFromResult(res, c.analysis.estimate);
  return { result: { look: createLook({ name, state: base, mode, target }) } };
}
function fitCurrent({ look }) {
  const c = need();
  const v = validateLook(look);
  if (!v.ok) throw new UweError('E_LOOK', `The look is not valid: ${v.errors[0].path} ${v.errors[0].message}`);
  const t0 = performance.now();
  const r = fitLook(v.value, c);
  return { result: { state: r.state, score: r.score, ms: performance.now() - t0 } };
}
// ---- sets (M5) ----
function thumb(img) {
  const t = downscale(img, THUMB_SIDE);
  const data = t === img ? img.data.slice() : t.data;
  return { width: t.width, height: t.height, buffer: data.buffer };
}
async function setAdd({ buffer, name }) {
  if (setItems.length >= SET_LIMIT) throw new UweError('E_LIMIT', `A set holds at most ${SET_LIMIT} photos.`);
  const keep = buffer.slice(0);
  const { full } = await decode(buffer);
  const proxy = downscale(full, SET_SIDE);
  const analysis = analyse(proxy);
  setItems.push({ name, buffer: keep, proxy, analysis });
  const th = thumb(proxy);
  return { result: { index: setItems.length - 1, name, width: full.width, height: full.height, thumb: th }, transfer: [th.buffer] };
}
function setClear() { setItems = []; return { result: {} }; }
// payload: {look, mode: 'absolute'|'adaptive', asIs: [indexes that use the look's parameters unchanged]}
function setApply({ look, mode, asIs }, id) {
  if (!setItems.length) throw new UweError('E_STATE', 'Add photos to the set first.');
  const v = validateLook(look);
  if (!v.ok) throw new UweError('E_LOOK', `The look is not valid: ${v.errors[0].path} ${v.errors[0].message}`);
  const chosen = createLook({ name: v.value.name, state: v.value.state, mode, target: v.value.target, created: v.value.created });
  const keep = new Set(asIs || []);
  const t0 = performance.now();
  const states = [], scores = [], after = [], thumbs = [];
  setItems.forEach((it, i) => {
    const r = keep.has(i) ? { state: cloneState(chosen.state), score: null } : fitLook(chosen, it);
    states.push(r.state); scores.push(r.score);
    const out = renderImage(it.proxy, r.state, it.analysis);
    after.push(out);
    thumbs.push(thumb(out));
    self.postMessage({ id, type: 'progress', done: i + 1, total: setItems.length });
  });
  const names = setItems.map((it) => it.name);
  const rep = setConsistency(setItems.map((it) => it.proxy), after, names);
  return { result: { states, scores, thumbs, consistency: rep, mode: chosen.mode, ms: performance.now() - t0 }, transfer: thumbs.map((t) => t.buffer) };
}
// Thumbnails of the originals, for the "before" view of the strip.
function setOpenFile({ index }) {
  const it = setItems[index];
  if (!it) throw new UweError('E_STATE', 'That photo is not in the set.');
  return load({ buffer: it.buffer.slice(0), name: it.name });
}
const handlers = { genPrepare, genApply, genReset, genState: () => ({ result: genState() }), setDepth, clearDepth, load, render, autocorrect, export: exportImage, release, setMask, dropMask, estimateWater, report, matchReference, lookFromImage, fitCurrent, setAdd, setClear, setApply, setOpenFile };
self.onmessage = async (ev) => {
  const { id, type, payload } = ev.data || {};
  const h = handlers[type];
  if (!h) { self.postMessage({ id, ok: false, error: { code: 'E_PROTOCOL', message: 'unknown request', recoverable: true } }); return; }
  try {
    const r = await h(payload || {}, id);
    self.postMessage({ id, ok: true, result: r.result }, r.transfer || []);
  } catch (e) {
    const known = e instanceof UweError;
    if (!known) console.error('pipeline worker', e);
    self.postMessage({ id, ok: false, error: { code: known ? e.code : 'E_WORKER', message: known ? e.message : 'Something went wrong. Your original is untouched.', recoverable: known ? e.recoverable : true } });
  }
};
