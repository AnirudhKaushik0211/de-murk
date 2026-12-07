// M0 spike worker: LaMa (lama_fp32.onnx) through ONNX Runtime Web directly. Lockdown first.
import './lockdown.mjs';
import './instr.mjs';
import * as ort from '/vendor/ort/ort.webgpu.min.mjs';

ort.env.wasm.wasmPaths = '/vendor/ort/';
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
const b64 = (ta) => { const u8 = new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
let session = null;

async function decode512(name) {
  const r = await fetch('/data/images/' + name);
  const bmp = await createImageBitmap(await r.blob());
  const cv = new OffscreenCanvas(512, 512); const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0, 512, 512);
  return cx.getImageData(0, 0, 512, 512).data;
}
const tasks = {
  async load({ ep, logLevel, debug }) {
    ort.env.logLevel = logLevel || 'warning';
    if (debug) ort.env.debug = true;
    const t0 = performance.now();
    session = await ort.InferenceSession.create('/models/Carve/LaMa-ONNX/lama_fp32.onnx', { executionProviders: [ep], logSeverityLevel: logLevel === 'verbose' ? 0 : 2, graphOptimizationLevel: 'all' });
    return { loadMs: performance.now() - t0, inputNames: session.inputNames, outputNames: session.outputNames, ortVersion: ort.env.versions, meta: session.inputMetadata || null };
  },
  async run({ image, reps, returnOutput, returnInput }) {
    const rgba = await decode512(image);
    const n = 512 * 512; const img = new Float32Array(3 * n); const mask = new Float32Array(n);
    for (let i = 0; i < n; i++) { img[i] = rgba[i * 4] / 255; img[n + i] = rgba[i * 4 + 1] / 255; img[2 * n + i] = rgba[i * 4 + 2] / 255; }
    // synthetic hole: a 120 x 160 rectangle and a 60 px disc (mask 1 = inpaint)
    for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) { const inRect = x >= 200 && x < 320 && y >= 180 && y < 340; const inDisc = (x - 400) ** 2 + (y - 120) ** 2 < 3600; if (inRect || inDisc) mask[y * 512 + x] = 1; }
    const times = []; let out;
    for (let i = 0; i < (reps || 1); i++) {
      const t = performance.now();
      out = await session.run({ image: new ort.Tensor('float32', img, [1, 3, 512, 512]), mask: new ort.Tensor('float32', mask, [1, 1, 512, 512]) });
      times.push(performance.now() - t);
    }
    const o = out[session.outputNames[0]]; const d = o.data; let mn = Infinity, mx = -Infinity, sum = 0, nan = 0;
    for (let i = 0; i < d.length; i++) { const v = d[i]; if (v !== v) { nan++; continue; } if (v < mn) mn = v; if (v > mx) mx = v; sum += v; }
    // mean abs difference outside the hole vs the input (outputs are expected to keep known pixels), in the output's own scale
    const res = { outDims: o.dims, outType: o.type, min: mn, max: mx, mean: sum / d.length, nan, firstMs: times[0], times, medianMs: times.slice().sort((a, b) => a - b)[Math.floor(times.length / 2)] };
    if (returnOutput) res.output = b64(d);
    if (returnInput) { res.input = b64(new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength)); res.mask = b64(mask); }
    return res;
  },
  async probeSession({ url, opts, logLevel }) {
    ort.env.logLevel = logLevel || 'warning';
    const t0 = performance.now();
    try { const s = await ort.InferenceSession.create(url, opts); const r = { ok: true, ms: performance.now() - t0, inputs: s.inputNames, outputs: s.outputNames }; await s.release(); return r; }
    catch (e) { return { ok: false, ms: performance.now() - t0, error: String(e && e.message || e), type: typeof e }; }
  },
  async dispose() { if (session) await session.release(); session = null; return {}; },
  async consoleLines() { return { lines: self.__uweConsole.slice(-60), important: self.__uweImportant.slice(0, 120), total: self.__uweTotalLines(), tail: self.__uweTail.slice(-80) }; },
};
self.onmessage = async (ev) => {
  const { id, task, args } = ev.data;
  try { self.postMessage({ id, ok: true, result: await tasks[task](args || {}) }); }
  catch (e) { self.postMessage({ id, ok: false, error: { name: e && e.name, message: String(e && e.message || e), stack: String(e && e.stack || '').split('\n').slice(0, 6).join('\n') } }); }
};
self.postMessage({ id: 0, ok: true, result: 'ready' });





