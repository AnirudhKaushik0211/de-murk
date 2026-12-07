import './lockdown.mjs';
// Pipeline worker (design 6.1): decode, analyse, render previews, tiled export. All pixel work happens here, off the main thread.
// Protocol: request {id, type, payload}; response {id, ok:true, result} or {id, ok:false, error:{code, message, recoverable}}; progress {id, type:'progress', done, total}.
// The lockdown message {type:'uwe-blocked'} can also arrive on this channel and is handled by the page.
import { UweError } from '../core/errors.mjs';
import { downscale, flattenAlphaOnWhite } from '../pipeline/proxy.mjs';
import { analyse, autoCorrectState } from '../pipeline/analyse.mjs';
import { renderImage } from '../pipeline/render.mjs';
import { renderTiled, TILE_SIZE } from '../pipeline/tiles.mjs';
import { validateEditState } from '../core/schema.mjs';

export const PREVIEW_SIDE = 1600;
export const DRAG_SIDE = 800; // smaller preview used while a slider is being dragged (design 6.3 mitigation)
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_PIXELS = 64e6;
const MAX_SIDE = 16384;

let current = null; // {name, full, proxy, analysis}

function sniff(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  return null;
}

async function load({ buffer, name }) {
  const t0 = performance.now();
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
  const full = { width, height, data: px.data };
  const t1 = performance.now();
  const proxy = downscale(full, PREVIEW_SIDE);
  const analysis = analyse(proxy);
  const state = autoCorrectState(analysis);
  const t2 = performance.now();
  current = { name, full, proxy, drag: downscale(proxy, DRAG_SIDE), analysis, state };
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
  const out = renderImage(drag ? c.drag : c.proxy, checkState(state), c.analysis);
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
  const out = renderTiled(c.full, state, c.analysis, { onTile: (done, total) => self.postMessage({ id, type: 'progress', done, total }) });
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

function release() { current = null; return { result: {} }; }

const handlers = { load, render, autocorrect, export: exportImage, release };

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
