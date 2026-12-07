'use strict';
// Diagnose why a model fails to create a session on the ORT Web WebGPU provider: try session-option variants in fresh workers (ORT Web directly, same version as Transformers.js 3.8.1).
// Usage: node run-ort-probe.cjs <models-relative-url> [tag]
const { session, writeLog, sleep } = require('./lib/harness.cjs');
const url = '/models/' + (process.argv[2] || 'Xenova/clipseg-rd64-refined/onnx/model_q4f16.onnx'); const tag = process.argv[3] || 'clipseg-q4f16';
const FREE = { image_batch_size: 1, sequence_length: 7, num_channels: 3, height: 352, width: 352, batch_size: 1 };
const VARIANTS = [
  ['webgpu default', { executionProviders: ['webgpu'] }],
  ['webgpu, optimisation disabled', { executionProviders: ['webgpu'], graphOptimizationLevel: 'disabled' }],
  ['webgpu, basic optimisation', { executionProviders: ['webgpu'], graphOptimizationLevel: 'basic' }],
  ['webgpu, free dimensions fixed', { executionProviders: ['webgpu'], freeDimensionOverrides: FREE }],
  ['webgpu, NCHW layout', { executionProviders: [{ name: 'webgpu', preferredLayout: 'NCHW' }] }],
  ['webgpu+wasm fallback list', { executionProviders: ['webgpu', 'wasm'] }],
  ['wasm only', { executionProviders: ['wasm'] }],
];
(async () => {
  const res = { url, variants: [] };
  for (const [label, opts] of VARIANTS) {
    const S = await session({});
    try {
      await S.json('window.uwe.registerSW()');
      await S.startWorker('o', 'lama-worker', '?csp=worker');
      const r = await S.call('o', 'probeSession', { url, opts, logLevel: 'warning' }, 600000);
      const lines = (await S.call('o', 'consoleLines')).result.lines.filter((l) => /fail|error|abort|not supported|unsupported|exception/i.test(l)).slice(0, 8);
      res.variants.push({ label, opts, result: r.ok ? r.result : { ok: false, error: r.error.message }, consoleHints: lines });
      console.log(label, JSON.stringify(res.variants[res.variants.length - 1].result).slice(0, 200));
    } catch (e) { res.variants.push({ label, error: e.message }); } finally { await S.close(); }
  }
  writeLog('m0-ort-probe-' + tag + '.json', res);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
