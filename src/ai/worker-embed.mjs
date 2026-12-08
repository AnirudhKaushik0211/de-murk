import '../workers/lockdown.mjs';
// Sentence-embedding worker for the Standard request matcher (design 11.2, M8). MiniLM-L6-v2 (8-bit) on single-threaded WASM (M0: WebGPU is slower for it).
// It returns only embedding vectors (normalised, mean pooled). The decision (accept, ask or refuse) is made by lang/matcher.mjs on the page.
import { T, isOutOfMemory } from './tf-env.mjs';
const ID = 'Xenova/all-MiniLM-L6-v2';
let extractor = null;
const tasks = {
  async load() {
    if (extractor) return { value: { loadMs: 0 } };
    const t0 = performance.now();
    extractor = await T.pipeline('feature-extraction', ID, { dtype: 'q8', device: 'wasm' });
    return { value: { loadMs: performance.now() - t0 } };
  },
  async embed({ texts }) {
    if (!extractor) await tasks.load();
    const t0 = performance.now();
    const out = await extractor(texts, { pooling: 'mean', normalize: true });
    const data = Float32Array.from(out.data);
    return { value: { n: out.dims[0], dim: out.dims[1], data, ms: performance.now() - t0 }, transfer: [data.buffer] };
  },
};
self.onmessage = async (ev) => {
  const { id, task, args } = ev.data || {};
  const fn = tasks[task];
  if (!fn) { self.postMessage({ id, ok: false, error: { code: 'E_PROTOCOL', message: 'unknown task' } }); return; }
  try {
    const r = await fn(args || {});
    self.postMessage({ id, ok: true, result: r.value }, r.transfer || []);
  } catch (e) {
    const oom = isOutOfMemory(e);
    self.postMessage({ id, ok: false, error: { code: oom ? 'E_OOM' : 'E_MODEL', message: oom ? 'Not enough memory for this on-device model on this device.' : `The on-device matcher failed: ${String(e && e.message || e).slice(0, 200)}` } });
  }
};
self.postMessage({ id: 0, ok: true, result: 'ready' });
