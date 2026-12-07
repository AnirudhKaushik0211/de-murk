// M0 spike page harness: service worker registration, worker RPC, WebLLM engine driver, event collectors. Driven over CDP by spike/run-*.cjs.
const uwe = { lockLog: [], instLog: [], swLog: [], blocked: [], pageViolations: [], workersCreated: [], blobUrls: [], workers: {}, engine: null, progress: [] };
window.uwe = uwe;

new BroadcastChannel('uwe-lock').onmessage = (e) => uwe.lockLog.push(e.data);
new BroadcastChannel('uwe-inst').onmessage = (e) => uwe.instLog.push(e.data);
document.addEventListener('securitypolicyviolation', (e) => uwe.pageViolations.push({ directive: e.violatedDirective, blocked: e.blockedURI, sample: e.sample }));

const RealWorker = window.Worker;
window.Worker = new Proxy(RealWorker, { construct(t, args) { uwe.workersCreated.push({ url: String(args[0]), opts: args[1] || null }); return Reflect.construct(t, args); } });
const realCreate = URL.createObjectURL.bind(URL);
URL.createObjectURL = (b) => { uwe.blobUrls.push({ type: b && b.type, size: b && b.size }); return realCreate(b); };

navigator.serviceWorker && navigator.serviceWorker.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'sw-seen') uwe.swLog.push(e.data);
  else if (e.data && e.data.type === 'uwe-blocked') uwe.blocked.push(e.data);
});

uwe.registerSW = async () => {
  if (!navigator.serviceWorker) return { ok: false, reason: 'no serviceWorker API' };
  const reg = await navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' });
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise((res) => { navigator.serviceWorker.addEventListener('controllerchange', res, { once: true }); setTimeout(res, 5000); });
  return { ok: !!navigator.serviceWorker.controller, scope: reg.scope };
};

uwe.startWorker = (key, name, qs) => new Promise((resolve, reject) => {
  const w = new Worker('/app/workers/' + name + '.mjs' + (qs || ''), { type: 'module', name: key });
  const pending = new Map(); let nextId = 1; let ready = false;
  w.onmessage = (ev) => {
    const m = ev.data;
    if (m && m.id === 0 && m.result === 'ready') { ready = true; return resolve(true); }
    const p = pending.get(m.id); if (p) { pending.delete(m.id); m.ok ? p.resolve(m.result) : p.reject(Object.assign(new Error(m.error.message), m.error)); }
  };
  w.onerror = (ev) => { const err = new Error('worker error: ' + (ev.message || 'script failed to load or evaluate')); if (!ready) reject(err); for (const p of pending.values()) p.reject(err); pending.clear(); };
  uwe.workers[key] = { w, call: (task, args) => new Promise((res, rej) => { const id = nextId++; pending.set(id, { resolve: res, reject: rej }); w.postMessage({ id, task, args }); }) };
  setTimeout(() => { if (!ready) reject(new Error('worker ready timeout')); }, 20000);
});
uwe.call = async (key, task, args) => {
  try { return { ok: true, result: await uwe.workers[key].call(task, args) }; }
  catch (e) { return { ok: false, error: { name: e.name, message: e.message, stack: e.stack } }; }
};
uwe.terminate = (key) => { if (uwe.workers[key]) { uwe.workers[key].w.terminate(); delete uwe.workers[key]; } return true; };
uwe.cacheInfo = async () => {
  const names = await caches.keys(); const out = {};
  for (const n of names) { const c = await caches.open(n); const keys = await c.keys(); out[n] = keys.map((r) => r.url); }
  const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
  return { names, entries: out, usage: est && est.usage, quota: est && est.quota };
};
uwe.clearCaches = async () => { for (const n of await caches.keys()) await caches.delete(n); return true; };
uwe.drain = () => { const o = { lockLog: uwe.lockLog.splice(0), instLog: uwe.instLog.splice(0), swLog: uwe.swLog.splice(0), blocked: uwe.blocked.splice(0), pageViolations: uwe.pageViolations.splice(0), workersCreated: uwe.workersCreated.splice(0), blobUrls: uwe.blobUrls.splice(0) }; return o; };

// ---- WebLLM driver (engine lives in a dedicated worker) ----
uwe.llmLoad = async ({ dir, id, lib, qs, vram }) => {
  const webllm = await import('/vendor/web-llm/index.js');
  uwe.webllm = webllm; uwe.progress = [];
  const origin = location.origin;
  const appConfig = { model_list: [{ model: origin + '/models/' + dir, model_id: id, model_lib: origin + '/models/libs/' + lib, vram_required_MB: vram || 1000, low_resource_required: true, overrides: { context_window_size: 4096 } }], useIndexedDBCache: false };
  uwe.appConfig = appConfig;
  const worker = new Worker('/app/workers/llm-worker.mjs' + (qs || ''), { type: 'module', name: 'llm' });
  uwe.llmWorker = worker;
  const t0 = performance.now();
  uwe.engine = await webllm.CreateWebWorkerMLCEngine(worker, id, { appConfig, initProgressCallback: (r) => { uwe.progress.push({ ms: Math.round(performance.now() - t0), p: r.progress, text: String(r.text).slice(0, 120) }); } });
  return { loadMs: performance.now() - t0, progressEvents: uwe.progress.length, lastProgress: uwe.progress[uwe.progress.length - 1] };
};
uwe.llmChat = async ({ system, user, schema, maxTokens }) => {
  const t0 = performance.now();
  const req = { messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0, max_tokens: maxTokens || 256, seed: 1 };
  if (schema) req.response_format = { type: 'json_object', schema: JSON.stringify(schema) };
  const r = await uwe.engine.chat.completions.create(req);
  return { ms: performance.now() - t0, text: r.choices[0].message.content, finish: r.choices[0].finish_reason, usage: r.usage };
};
uwe.llmRuntimeStats = async () => (uwe.engine && uwe.engine.runtimeStatsText ? await uwe.engine.runtimeStatsText() : null);
uwe.llmUnload = async () => { if (uwe.engine) { await uwe.engine.unload(); } return true; };
uwe.ready = true;
document.getElementById('out').textContent = 'ready';
