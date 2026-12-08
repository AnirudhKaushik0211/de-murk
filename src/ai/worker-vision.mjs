import '../workers/lockdown.mjs';
// Vision model worker (M8): depth (Depth Anything V2 small, uint8) and text-prompted masks (CLIPSeg rd64, uint8), both on single-threaded WASM.
// Only one of the two models is held at a time (design 13.3): loading one disposes the other. The worker returns only a depth map (Float32, one channel)
// or mask logits; it never sees an EditState and never returns pixels (design 10).
// Protocol: {id, task, args} -> {id, ok, result} | {id, ok:false, error:{code, message}}.
import { T, isOutOfMemory } from './tf-env.mjs';
import { depthInput, segInput, SEG_SIDE } from './preprocess.mjs';
const DEPTH_ID = 'onnx-community/depth-anything-v2-small';
const SEG_ID = 'Xenova/clipseg-rd64-refined';
let held = null; // { kind: 'depth'|'seg', model, tokenizer }
async function hold(kind) {
  if (held && held.kind === kind) return { loadMs: 0, reused: true };
  if (held) { try { await held.model.dispose(); } catch (e) { /* already gone */ } held = null; }
  const t0 = performance.now();
  if (kind === 'depth') held = { kind, model: await T.AutoModelForDepthEstimation.from_pretrained(DEPTH_ID, { dtype: 'uint8', device: 'wasm' }) };
  else held = { kind, tokenizer: await T.AutoTokenizer.from_pretrained(SEG_ID), model: await T.CLIPSegForImageSegmentation.from_pretrained(SEG_ID, { dtype: 'uint8', device: 'wasm' }) };
  return { loadMs: performance.now() - t0, reused: false };
}
const tasks = {
  async load({ kind }) { return hold(kind); },
  // args: { rgba (Uint8ClampedArray), width, height } or { tensor: {width, height, data} } (the evaluation parity check sends the tensor itself)
  async depth({ rgba, width, height, tensor }) {
    const ld = await hold('depth');
    const inp = tensor || depthInput(rgba, width, height);
    const t0 = performance.now();
    const out = await held.model({ pixel_values: new T.Tensor('float32', inp.data, [1, 3, inp.height, inp.width]) });
    const d = out.predicted_depth;
    const dims = d.dims; // [1, h, w] or [h, w]
    const h = dims[dims.length - 2], w = dims[dims.length - 1];
    const data = Float32Array.from(d.data);
    return { value: { width: w, height: h, data, inputWidth: inp.width, inputHeight: inp.height, ms: performance.now() - t0, loadMs: ld.loadMs }, transfer: [data.buffer] };
  },
  // args: { rgba, width, height, prompts: [text] } -> logits per prompt, 352 x 352 each
  async segment({ rgba, width, height, prompts, tensor }) {
    const ld = await hold('seg');
    const inp = tensor || segInput(rgba, width, height);
    const n = prompts.length;
    const t0 = performance.now();
    const text = held.tokenizer(prompts, { padding: true, truncation: true });
    const pix = new Float32Array(n * inp.data.length);
    for (let i = 0; i < n; i++) pix.set(inp.data, i * inp.data.length);
    const out = await held.model({ ...text, pixel_values: new T.Tensor('float32', pix, [n, 3, SEG_SIDE, SEG_SIDE]) });
    const logits = Float32Array.from(out.logits.data);
    return { value: { prompts, side: SEG_SIDE, logits, ms: performance.now() - t0, loadMs: ld.loadMs }, transfer: [logits.buffer] };
  },
  async release() { if (held) { try { await held.model.dispose(); } catch (e) { /* gone */ } held = null; } return { value: {} }; },
};
self.onmessage = async (ev) => {
  const { id, task, args } = ev.data || {};
  const fn = tasks[task];
  if (!fn) { self.postMessage({ id, ok: false, error: { code: 'E_PROTOCOL', message: 'unknown task' } }); return; }
  try {
    const r = await fn(args || {});
    const v = r && 'value' in r ? r : { value: r };
    self.postMessage({ id, ok: true, result: v.value }, v.transfer || []);
  } catch (e) {
    const oom = isOutOfMemory(e);
    self.postMessage({ id, ok: false, error: { code: oom ? 'E_OOM' : 'E_MODEL', message: oom ? 'Not enough memory for this on-device model on this device.' : `The on-device model failed: ${String(e && e.message || e).slice(0, 200)}` } });
  }
};
self.postMessage({ id: 0, ok: true, result: 'ready' });
