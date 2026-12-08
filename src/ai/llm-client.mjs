// Page-side client of the language-model worker (WIDE, M9; design 11.3, 13.3). Loads the vendored WebLLM library only when the model is first used, starts
// ai/worker-llm.mjs, and exposes one call: generate(messages) -> text, with JSON-schema constrained decoding and greedy sampling (lang/llm-prompt.mjs).
// One heavy model at a time (NFR-02): the engine is unloaded and the worker ended after `idleMs` without a request, and an out-of-memory error ends it and
// turns the feature off for the session (E_OOM, design 13.3). The model files are read from this site (the manager stored them; the service worker serves
// them from Cache Storage), and the worker's lockdown refuses every other address.
import { UweError } from '../core/errors.mjs';
import { LLM_SAMPLING, PLAN_JSON_SCHEMA } from '../lang/llm-prompt.mjs';
const WEBLLM_URL = new URL('../../vendor/web-llm/index.js', import.meta.url);
const WORKER_URL = new URL('./worker-llm.mjs', import.meta.url);
const looksLikeOom = (e) => /out of memory|OOM|Device was lost|GPUOutOfMemory|allocation|Array buffer allocation failed/i.test(String(e && (e.message || e)));
// entry: the manifest model entry ({ webllm: { modelId, dir, lib, vramMB } }). modelsUrl: absolute URL of the models folder, ending in "/".
export function createLlmClient({ modelsUrl, entry, diagnostics = null, idleMs = 120000, onIdle = null, onOff = null }) {
  let lib = null, worker = null, engine = null, loading = null, idleTimer = null, off = false;
  const info = { loadMs: null, lastMs: null, modelId: entry.webllm.modelId, build: entry.webllm.build, runs: 0 };
  const cfg = () => ({
    model_list: [{ model: new URL(entry.webllm.dir, modelsUrl).href, model_id: entry.webllm.modelId, model_lib: new URL(entry.webllm.lib, modelsUrl).href, vram_required_MB: entry.webllm.vramMB, low_resource_required: true, overrides: { context_window_size: 4096 } }],
    useIndexedDBCache: false,
  });
  async function stop() {
    clearTimeout(idleTimer); idleTimer = null;
    const e = engine; engine = null;
    try { if (e) await e.unload(); } catch (err) { /* the worker is ended next anyway */ }
    if (worker) { try { worker.terminate(); } catch (err) { /* gone */ } worker = null; }
    if (onIdle) onIdle();
  }
  function arm() { clearTimeout(idleTimer); if (idleMs > 0) idleTimer = setTimeout(() => { stop(); }, idleMs); }
  async function ensure(onProgress) {
    if (off) throw new UweError('E_OFF', 'The on-device language model is off for this session because the device ran out of memory.', false);
    if (engine) return engine;
    if (loading) return loading;
    loading = (async () => {
      const t0 = performance.now();
      try {
        lib = lib || (await import(WEBLLM_URL.href));
        worker = new Worker(WORKER_URL, { type: 'module', name: 'llm' });
        worker.addEventListener('message', (ev) => { const m = ev.data; if (m && m.type === 'uwe-blocked' && diagnostics) diagnostics.blocked.push({ source: 'worker-llm', ...m }); });
        engine = await lib.CreateWebWorkerMLCEngine(worker, entry.webllm.modelId, { appConfig: cfg(), initProgressCallback: (r) => { if (onProgress) onProgress(r); } });
        info.loadMs = performance.now() - t0;
        return engine;
      } catch (e) {
        info.lastError = String(e && (e.stack || e.message) || e).slice(0, 600);
        await stop();
        if (looksLikeOom(e)) { off = true; if (onOff) onOff(e); throw new UweError('E_OOM', 'Not enough memory for this on-device model on this device.', false); }
        throw new UweError('E_MODEL', `The on-device language model could not start: ${String(e && e.message || e).slice(0, 160)}`, true);
      } finally { loading = null; }
    })();
    return loading;
  }
  // messages: chat messages (lang/llm-prompt.buildMessages). opts: { onProgress, maxTokens }. Returns the model's text.
  async function generate(messages, opts = {}) {
    const eng = await ensure(opts.onProgress);
    clearTimeout(idleTimer);
    const t0 = performance.now();
    try {
      const r = await eng.chat.completions.create({ messages, ...LLM_SAMPLING, max_tokens: opts.maxTokens || LLM_SAMPLING.max_tokens, response_format: { type: 'json_object', schema: JSON.stringify(PLAN_JSON_SCHEMA) } });
      info.lastMs = performance.now() - t0; info.runs++;
      return String(r.choices[0].message.content || '');
    } catch (e) {
      if (looksLikeOom(e)) { off = true; await stop(); if (onOff) onOff(e); throw new UweError('E_OOM', 'Not enough memory for this on-device model on this device.', false); }
      throw new UweError('E_MODEL', `The on-device language model failed: ${String(e && e.message || e).slice(0, 160)}`, true);
    } finally { arm(); }
  }
  return { generate, load: ensure, unload: stop, info, get isOff() { return off; }, get loaded() { return !!engine; } };
}
