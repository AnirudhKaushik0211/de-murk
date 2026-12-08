import '../workers/lockdown.mjs';
// Object-removal worker (WIDE, M9; FR-41, design 10). Runs LaMa through ONNX Runtime Web on the processor (WebAssembly, one thread): M0 found that WebGPU builds
// the session with CPU-fallback nodes and then aborts in run(), so WebAssembly is the only backend. The model bytes are read from Cache Storage `uwe-models-v1`,
// where the model manager put them after consent; a missing file is an error, not a request (and the lockdown above would refuse any other address anyway).
// It receives one 512 x 512 square and its mask, and returns 512 x 512 RGB pixels: the only model output in the app that becomes pixels (AC-24).
// Protocol: {id, task, args} -> {id, ok, result} | {id, ok:false, error:{code, message}}.
import * as ort from '../../vendor/ort/ort.webgpu.min.mjs';
import { toTensors, planarToRgb, MODEL_PATH, SIDE } from './lama.mjs';
const appBase = new URL('../../', import.meta.url);
const CACHE_NAME = 'uwe-models-v1';
ort.env.wasm.wasmPaths = new URL('vendor/transformers/', appBase).href; // the ORT files that the Standard runtime already carries (same version)
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
let session = null;
const isOom = (e) => typeof e === 'number' || e instanceof RangeError || /out of memory|bad_alloc|Array buffer allocation failed|memory access out of bounds|Aborted\(|^\d+$/i.test(String(e && (e.message || e)));
const tasks = {
  async load() {
    if (session) return { loadMs: 0 };
    const t0 = performance.now();
    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(new URL('models/' + MODEL_PATH, appBase).href);
    if (!hit) throw new Error('the object-removal model is not downloaded');
    let bytes = new Uint8Array(await hit.arrayBuffer());
    session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    bytes = null;
    return { loadMs: performance.now() - t0 };
  },
  // args: { rgb: Uint8Array(512*512*3), mask: Uint8Array(512*512) } -> { rgb: Uint8Array, ms, loadMs }
  async run({ rgb, mask }) {
    const ld = await tasks.load();
    const { image, mask: m } = toTensors(rgb, mask);
    const t0 = performance.now();
    const out = await session.run({ image: new ort.Tensor('float32', image, [1, 3, SIDE, SIDE]), mask: new ort.Tensor('float32', m, [1, 1, SIDE, SIDE]) });
    const res = planarToRgb(out[session.outputNames[0]].data);
    return { rgb: res, ms: performance.now() - t0, loadMs: ld.loadMs };
  },
  async release() { if (session) { try { await session.release(); } catch (e) { /* gone */ } session = null; } return {}; },
};
self.onmessage = async (ev) => {
  const { id, task, args } = ev.data || {};
  const fn = tasks[task];
  if (!fn) { self.postMessage({ id, ok: false, error: { code: 'E_PROTOCOL', message: 'unknown task' } }); return; }
  try {
    const r = await fn(args || {});
    self.postMessage({ id, ok: true, result: r }, r && r.rgb ? [r.rgb.buffer] : []);
  } catch (e) {
    const oom = isOom(e);
    self.postMessage({ id, ok: false, error: { code: oom ? 'E_OOM' : 'E_MODEL', message: oom ? 'Not enough memory for this on-device model on this device.' : `The object-removal model failed: ${String(e && e.message || e).slice(0, 200)}` } });
  }
};
self.postMessage({ id: 0, ok: true, result: 'ready' });
