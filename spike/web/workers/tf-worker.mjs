// M0 spike worker for Transformers.js 3.8.1 models (MiniLM, CLIPSeg, Depth Anything V2 small). Lockdown is imported FIRST (design 14 layer 3).
import './lockdown.mjs';
import './instr.mjs';
import * as T from '/vendor/transformers/transformers.min.js';

const { env } = T;
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = '/models/';
env.useBrowserCache = true;
// 3.8.1 hard-codes the cache name 'transformers-cache' (no env.cacheKey); a custom cache object is the supported way to use our own name.
const uweCache = caches.open('uwe-models-v1');
env.useCustomCache = true;
env.customCache = { match: async (k) => (await uweCache).match(k), put: async (k, r) => (await uweCache).put(k, r) };
env.backends.onnx.wasm.wasmPaths = '/vendor/transformers/';
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;

const b64 = (ta) => { const u8 = new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const state = {};

async function decode(name, maxSide) {
  const r = await fetch('/data/images/' + name);
  const bmp = await createImageBitmap(await r.blob());
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const cv = new OffscreenCanvas(w, h); const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0, w, h);
  const d = cx.getImageData(0, 0, w, h);
  return { w, h, rgba: d.data };
}
const toRaw = (img) => new T.RawImage(img.rgba, img.w, img.h, 4).rgb();

const tasks = {
  async info() {
    let gpu = null;
    try { const a = await navigator.gpu.requestAdapter(); gpu = a ? { features: [...a.features], f16: a.features.has('shader-f16'), maxBufferSize: a.limits.maxBufferSize } : null; } catch (e) { gpu = { error: String(e) }; }
    return { gpu, sab: typeof SharedArrayBuffer !== 'undefined', coi: self.crossOriginIsolated, version: T.env.version, hasPerformanceMemory: !!(self.performance && performance.memory) };
  },
  async decodeImage({ name, maxSide }) { const im = await decode(name, maxSide); return { w: im.w, h: im.h, rgba: b64(im.rgba) }; },

  async embedLoad({ device, proxy }) {
    if (proxy) env.backends.onnx.wasm.proxy = true;
    const t0 = performance.now();
    state.embed = await T.pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', { dtype: 'q8', device });
    return { loadMs: performance.now() - t0 };
  },
  async embedRun({ texts, reps }) {
    const times = []; let out;
    for (let i = 0; i < (reps || 1); i++) { const t = performance.now(); out = await state.embed(texts, { pooling: 'mean', normalize: true }); times.push(performance.now() - t); }
    return { dims: out.dims, data: b64(out.data), firstMs: times[0], medianMs: median(times), times };
  },

  async clipsegLoad({ dtype, device, logLevel }) {
    if (logLevel) env.backends.onnx.logLevel = logLevel;
    const id = 'Xenova/clipseg-rd64-refined'; const t0 = performance.now();
    state.cs = { tok: await T.AutoTokenizer.from_pretrained(id), proc: await T.AutoProcessor.from_pretrained(id) };
    const tTok = performance.now();
    state.cs.model = await T.CLIPSegForImageSegmentation.from_pretrained(id, { dtype, device });
    return { loadMs: performance.now() - t0, tokenizerMs: tTok - t0, modelMs: performance.now() - tTok };
  },
  async clipsegRun({ image, maxSide, prompts, returnLogits, returnPixels, returnInputs }) {
    const im = await decode(image, maxSide); const raw = toRaw(im);
    const t0 = performance.now();
    const text = state.cs.tok(prompts, { padding: true, truncation: true });
    const pix = await state.cs.proc(Array(prompts.length).fill(raw));
    const t1 = performance.now();
    const out = await state.cs.model({ ...text, ...pix });
    const t2 = performance.now();
    const res = { dims: out.logits.dims, preMs: t1 - t0, modelMs: t2 - t1, totalMs: t2 - t0 };
    if (returnLogits) res.logits = b64(out.logits.data);
    if (returnPixels) res.rgba = b64(im.rgba);
    if (returnInputs) res.inputs = { pixel_values: { dims: pix.pixel_values.dims, data: b64(pix.pixel_values.data) }, input_ids: { dims: text.input_ids.dims, data: Array.from(text.input_ids.data, Number) }, attention_mask: { dims: text.attention_mask.dims, data: Array.from(text.attention_mask.data, Number) } };
    res.w = im.w; res.h = im.h;
    return res;
  },

  async depthLoad({ dtype, device, logLevel }) {
    if (logLevel) env.backends.onnx.logLevel = logLevel;
    const id = 'onnx-community/depth-anything-v2-small'; const t0 = performance.now();
    state.dp = { proc: await T.AutoProcessor.from_pretrained(id) };
    const tP = performance.now();
    state.dp.model = await T.AutoModelForDepthEstimation.from_pretrained(id, { dtype, device });
    return { loadMs: performance.now() - t0, processorMs: tP - t0, modelMs: performance.now() - tP };
  },
  async depthRun({ image, maxSide, returnDepth, returnPixels, returnInputs }) {
    const im = await decode(image, maxSide); const raw = toRaw(im);
    const t0 = performance.now();
    const inp = await state.dp.proc(raw);
    const t1 = performance.now();
    const out = await state.dp.model(inp);
    const t2 = performance.now();
    const d = out.predicted_depth;
    const res = { dims: d.dims, inputDims: inp.pixel_values.dims, preMs: t1 - t0, modelMs: t2 - t1, totalMs: t2 - t0, w: im.w, h: im.h };
    if (returnDepth) res.depth = b64(d.data);
    if (returnPixels) res.rgba = b64(im.rgba);
    if (returnInputs) res.inputs = { pixel_values: { dims: inp.pixel_values.dims, data: b64(inp.pixel_values.data) } };
    return res;
  },
  async dispose() { for (const k of Object.keys(state)) { const v = state[k]; if (v && v.model && v.model.dispose) await v.model.dispose(); } return {}; },
  async consoleLines() { return { lines: self.__uweConsole.slice(-60), important: self.__uweImportant.slice(0, 120), total: self.__uweTotalLines(), tail: self.__uweTail.slice(-80) }; },
};

tasks.probe = async ({ url, ws }) => {
  const out = {};
  try { await fetch(url); out.fetch = 'resolved'; } catch (e) { out.fetch = 'rejected: ' + e.message; }
  try { const x = new XMLHttpRequest(); x.open('GET', url); await new Promise((r) => { x.onload = () => { out.xhrResult = 'load ' + x.status; r(); }; x.onerror = () => { out.xhrResult = 'error event'; r(); }; x.send(); setTimeout(r, 3000); }); out.xhr = 'sent'; } catch (e) { out.xhr = 'threw: ' + e.message; }
  try { const s = new WebSocket(ws || 'wss://example.com/'); out.ws = 'constructed'; await new Promise((r) => { s.onerror = () => { out.wsResult = 'error event'; r(); }; s.onopen = () => { out.wsResult = 'OPEN'; s.close(); r(); }; setTimeout(r, 3000); }); } catch (e) { out.ws = 'threw: ' + e.message; }
  try { 'use strict'; Object.defineProperty(self, 'fetch', { value: () => 'restored' }); out.redefine = 'redefined: ' + String(self.fetch).slice(0, 30); } catch (e) { out.redefine = 'threw: ' + e.message; }
  try { self.fetch = () => 'assigned'; out.assign = 'assignment ' + (String(self.fetch).includes('assigned') ? 'WORKED' : 'silently ignored'); } catch (e) { out.assign = 'threw: ' + e.message; }
  return out;
};
self.onmessage = async (ev) => {
  const { id, task, args } = ev.data;
  try { const result = await tasks[task](args || {}); self.postMessage({ id, ok: true, result }); }
  catch (e) { self.postMessage({ id, ok: false, error: { name: e && e.name, message: String(e && e.message || e), stack: String(e && e.stack || '').split('\n').slice(0, 6).join('\n') } }); }
};
self.postMessage({ id: 0, ok: true, result: 'ready' });







