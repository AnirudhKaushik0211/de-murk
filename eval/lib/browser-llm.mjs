// The Wide language model for the evaluation (eval-plan 4 arm A8 and 9.3): the model is browser-only, so the parse run starts headless Edge over CDP, serves
// the built app from 127.0.0.1, installs the f16 build with the product's own model manager (consent: true, as the dialog's OK button does), and loads the
// product's own client (src/ai/llm-client.mjs, the WebLLM worker with the lockdown). generate(messages) runs one constrained greedy completion in that page
// and returns its text. The decision around it (validation, retry, refusal, fallback) runs in Node with the same lang/llm-plan.mjs the page uses.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { build } from '../../scripts/build.mjs';
import { createServer } from '../../scripts/serve.mjs';
const require = createRequire(import.meta.url);
const { openEdge } = require('../../scripts/lib/browser.cjs');
export const LLM_ENTRY = 'llm-f16';
// The language model was removed from the product manifest in M10; the evaluation reads its entry from eval/evaluated-models.json.
const EVALUATED_JSON = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'evaluated-models.json'), 'utf8');
export async function startBrowserLlm() {
  const b = await build();
  if (b.problems.length) throw new Error(`build scan: ${b.problems.join('; ')}`);
  const log = [];
  const srv = await createServer({ root: b.outDir, log });
  const d = await openEdge({});
  const ev = (s, ms) => d.evaluate(s, ms);
  const ready = () => d.waitFor(async () => (await ev("/^Ready/.test(document.getElementById('status').textContent)")) || null, 30000);
  await d.goto(srv.origin + '/'); await ready();
  await ev('navigator.serviceWorker.ready.then(() => true)');
  await d.goto(srv.origin + '/'); await ready();
  const t0 = Date.now();
  await ev(`(async () => { const { createManager } = await import('/src/models/manager.mjs'); const manifest = await JSON.parse(${JSON.stringify(EVALUATED_JSON)}); await createManager({ manifest, modelsUrl: location.origin + '/models/' }).install([${JSON.stringify(LLM_ENTRY)}], { consent: true }); return true; })()`, 900000);
  const installMs = Date.now() - t0;
  const adapter = await ev(`(async () => { const a = await navigator.gpu.requestAdapter(); const i = a.info || {}; return { vendor: i.vendor || null, architecture: i.architecture || null, f16: a.features.has('shader-f16') }; })()`, 30000);
  await ev(`(async () => {
    const { createLlmClient } = await import('/src/ai/llm-client.mjs');
    const manifest = await JSON.parse(${JSON.stringify(EVALUATED_JSON)});
    window.__uweEvalLlm = createLlmClient({ modelsUrl: location.origin + '/models/', entry: manifest.models.find((m) => m.id === ${JSON.stringify(LLM_ENTRY)}), idleMs: 0 });
    return true;
  })()`, 60000);
  const tl = Date.now();
  await ev('window.__uweEvalLlm.load().then(() => true)', 600000);
  const loadMs = Date.now() - tl;
  const generate = async (messages) => {
    const r = await ev(`window.__uweEvalLlm.generate(${JSON.stringify(messages)}).then((t) => ({ ok: true, t }), (e) => ({ ok: false, e: String(e && e.message || e) }))`, 600000);
    if (!r.ok) throw new Error(r.e);
    return r.t;
  };
  const offOrigin = () => log.filter((e) => !/^\//.test(e.path)).length;
  const close = async () => { try { await d.close(); } finally { await srv.close(); } };
  return { generate, close, info: { browser: d.version, adapter, installMs, loadMs, entry: LLM_ENTRY }, offOrigin };
}
