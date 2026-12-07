'use strict';
// M0 items 1 and 5 (browser half): load and run MiniLM, CLIPSeg, Depth Anything V2 small in a dedicated worker (lockdown first) under the design CSP, one fresh browser profile per configuration.
// Records load ms, first-run and steady latency, process memory peaks, bytes served, CSP violations, lockdown/service-worker counts. Saves outputs under spike/tmp/out for the Node parity step.
// Usage: node run-models.cjs <config>... | all     (configs: see CONFIGS)
const fs = require('fs'); const path = require('path');
const { session, writeLog, b64ToF32, audit } = require('./lib/harness.cjs');
const TMP = path.join(__dirname, 'tmp'); const PIX = path.join(TMP, 'pix'); const OUT = path.join(TMP, 'out');
const IMAGES = Array.from({ length: 10 }, (_, i) => 'ext' + String(i + 1).padStart(2, '0') + '.jpg');
const MAXSIDE = 640;
const PROMPTS = ['water', 'a fish', 'a diver', 'coral', 'sand', 'the sky'];
const CONFIGS = {
  'minilm-q8-wasm': { model: 'minilm', dtype: 'q8', device: 'wasm' },
  'minilm-q8-webgpu': { model: 'minilm', dtype: 'q8', device: 'webgpu' },
  'clipseg-q4f16-webgpu': { model: 'clipseg', dtype: 'q4f16', device: 'webgpu' },
  'clipseg-uint8-wasm': { model: 'clipseg', dtype: 'uint8', device: 'wasm' },
  'clipseg-uint8-webgpu': { model: 'clipseg', dtype: 'uint8', device: 'webgpu' },
  'clipseg-q4f16-wasm': { model: 'clipseg', dtype: 'q4f16', device: 'wasm' },
  'depth-q4f16-webgpu': { model: 'depth', dtype: 'q4f16', device: 'webgpu' },
  'depth-uint8-wasm': { model: 'depth', dtype: 'uint8', device: 'wasm' },
  'depth-uint8-webgpu': { model: 'depth', dtype: 'uint8', device: 'webgpu' },
  'depth-q4f16-wasm': { model: 'depth', dtype: 'q4f16', device: 'wasm' },
};
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const SENTENCES = ['make the water look clearer', 'less green please', 'brighten the shadows a bit', 'remove the diver from the picture', 'a recipe for tomato soup', 'warmer colours', 'undo that', 'increase contrast a lot'];

async function runConfig(name) {
  const cfg = CONFIGS[name]; const res = { config: name, cfg, images: IMAGES.length, maxSide: MAXSIDE, error: null };
  const S = await session({});
  res.browser = S.browserVersion;
  try {
    res.sw = await S.json('window.uwe.registerSW()');
    await S.startWorker('tf', 'tf-worker', '?csp=worker');
    res.workerInfo = (await S.call('tf', 'info')).result;
    const logStart = (await S.serverLog()).length;
    await new Promise((r) => setTimeout(r, 1500));
    res.memBaseline = S.baseline();
    const t0 = Date.now();
    const loadArgs = { dtype: cfg.dtype, device: cfg.device };
    const load = await S.call('tf', cfg.model === 'minilm' ? 'embedLoad' : cfg.model + 'Load', loadArgs);
    if (!load.ok) { res.error = { stage: 'load', ...load.error }; return res; }
    res.load = load.result; res.loadWallMs = Date.now() - t0;
    res.memAfterLoad = S.mem(t0, Date.now());
    const tRun = Date.now();
    if (cfg.model === 'minilm') {
      const r = await S.call('tf', 'embedRun', { texts: SENTENCES, reps: 1 }); if (!r.ok) { res.error = { stage: 'run', ...r.error }; return res; }
      const one = await S.call('tf', 'embedRun', { texts: [SENTENCES[0]], reps: 12 });
      res.run = { dims: r.result.dims, batch8FirstMs: r.result.firstMs, single: { firstMs: one.result.firstMs, medianMs: one.result.medianMs, times: one.result.times } };
      fs.mkdirSync(path.join(OUT, name), { recursive: true });
      fs.writeFileSync(path.join(OUT, name, 'emb.f32'), Buffer.from(r.result.data, 'base64'));
    } else {
      const per = []; fs.mkdirSync(path.join(OUT, name), { recursive: true }); fs.mkdirSync(PIX, { recursive: true });
      for (const img of IMAGES) {
        const args = cfg.model === 'clipseg' ? { image: img, maxSide: MAXSIDE, prompts: PROMPTS, returnLogits: true, returnPixels: true, returnInputs: true } : { image: img, maxSide: MAXSIDE, returnDepth: true, returnPixels: true, returnInputs: true };
        const r = await S.call('tf', cfg.model + 'Run', args);
        if (!r.ok) { res.error = { stage: 'run ' + img, ...r.error }; break; }
        const x = r.result;
        const pixFile = path.join(PIX, img + '.json');
        if (!fs.existsSync(pixFile)) fs.writeFileSync(pixFile, JSON.stringify({ w: x.w, h: x.h, rgba: x.rgba }));
        const data = cfg.model === 'clipseg' ? x.logits : x.depth;
        fs.writeFileSync(path.join(OUT, name, img + '.f32'), Buffer.from(data, 'base64'));
        if (x.inputs) { const id = path.join(TMP, 'inputs-' + cfg.model); fs.mkdirSync(id, { recursive: true }); fs.writeFileSync(path.join(id, img + '.json'), JSON.stringify(x.inputs)); }
        per.push({ image: img, w: x.w, h: x.h, dims: x.dims, inputDims: x.inputDims, preMs: Math.round(x.preMs), modelMs: Math.round(x.modelMs), totalMs: Math.round(x.totalMs) });
      }
      res.perImage = per;
      // steady state with a fixed input shape: the same image five more times (WebGPU recompiles shaders when the input shape changes, so per-image numbers above include that)
      const rep = [];
      for (let k = 0; k < 5 && !res.error; k++) { const r = await S.call('tf', cfg.model + 'Run', cfg.model === 'clipseg' ? { image: IMAGES[0], maxSide: MAXSIDE, prompts: PROMPTS } : { image: IMAGES[0], maxSide: MAXSIDE }); if (r.ok) rep.push(Math.round(r.result.totalMs)); }
      res.repeatSameImageMs = rep; res.repeatSameImageMedianMs = median(rep);
      if (cfg.model === 'clipseg' && !res.error) { // the product asks for one region phrase at a time: image encoder runs once per prompt, so time batch 1 as well
        const one = [];
        for (let k = 0; k < 5; k++) { const r = await S.call('tf', 'clipsegRun', { image: IMAGES[0], maxSide: MAXSIDE, prompts: ['water'] }); if (r.ok) one.push(Math.round(r.result.totalMs)); }
        res.singlePromptMs = one; res.singlePromptFirstMs = one[0]; res.singlePromptMedianExclFirstMs = median(one.slice(1));
      }
      const rest = per.slice(1).map((p) => p.totalMs);
      res.run = { firstTotalMs: per[0] && per[0].totalMs, medianTotalMsExclFirst: median(rest), minTotalMs: Math.min(...rest), maxTotalMs: Math.max(...rest), medianModelMsExclFirst: median(per.slice(1).map((p) => p.modelMs)) };
    }
    res.memPeakRun = S.mem(t0, Date.now());
    res.wallRunMs = Date.now() - tRun;
    const d = await S.drain();
    const slog = (await S.serverLog()).slice(logStart);
    res.server = { requests: slog.length, modelBytes: slog.filter((e) => e.path.startsWith('/models/') && e.status < 300).reduce((s, e) => s + e.bytes, 0), vendorBytes: slog.filter((e) => e.path.startsWith('/vendor/') && e.status < 300).reduce((s, e) => s + e.bytes, 0), ranged: slog.filter((e) => e.range).length, notFound: slog.filter((e) => e.status >= 400).map((e) => e.path),
      modelPaths: [...new Set(slog.filter((e) => e.path.startsWith('/models/')).map((e) => e.path))] };
    res.csp = { pageViolations: d.pageViolations, workerViolations: d.instLog.filter((x) => x.kind === 'csp-violation') };
    res.workerBehaviour = { workersCreated: d.workersCreated.length, blobUrlsInPage: d.blobUrls.length, inst: d.instLog.filter((x) => x.kind !== 'csp-violation') };
    res.lockdown = { calls: d.lockLog.length, blocked: d.lockLog.filter((x) => !x.ok).map((x) => x.url), apis: [...new Set(d.lockLog.map((x) => x.api))] };
    res.swSaw = { total: d.swLog.length, blocked: d.blocked.length };
    res.netAudit = audit(slog, d);
    res.cacheInfo = await S.json('window.uwe.cacheInfo()');
    // warm start: new worker, same profile; model files should come from Cache Storage (no /models/ onnx request reaches the server)
    S.ev('window.uwe.terminate("tf")'); await S.startWorker('tf2', 'tf-worker', '?csp=worker');
    const before = (await S.serverLog()).length; const tw = Date.now();
    const l2 = await S.call('tf2', cfg.model === 'minilm' ? 'embedLoad' : cfg.model + 'Load', loadArgs);
    const after = (await S.serverLog()).slice(before);
    res.warmLoad = { ok: l2.ok, loadMs: l2.ok ? l2.result.loadMs : null, error: l2.ok ? null : l2.error.message, serverRequests: after.map((e) => e.path), onnxFetchedFromServer: after.some((e) => e.path.endsWith('.onnx')), wallMs: Date.now() - tw };
    res.consoleTail = (await S.call('tf2', 'consoleLines')).result.lines.slice(-12);
    res.browserErrors = S.b.errors.slice(0, 10);
  } catch (e) { res.error = { stage: 'harness', message: e.message }; }
  finally { await S.close(); }
  return res;
}
(async () => {
  let names = process.argv.slice(2); if (names.includes('all')) names = Object.keys(CONFIGS);
  for (const n of names) {
    const t = Date.now(); const r = await runConfig(n); r.finishedAt = new Date().toISOString(); r.totalWallMs = Date.now() - t;
    writeLog('m0-models-' + n + (process.env.UWE_BROWSER ? '-' + process.env.UWE_BROWSER : '') + '.json', r);
    console.log(n, r.error ? 'ERROR ' + JSON.stringify(r.error).slice(0, 300) : 'ok', 'load', r.load && Math.round(r.load.loadMs), 'ms; run', String(JSON.stringify(r.run)).slice(0, 200), '; peak', r.memPeakRun && r.memPeakRun.total_priv_MB, 'MB');
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });






