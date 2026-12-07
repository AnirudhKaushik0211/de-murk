'use strict';
// M0 item 3: LaMa (lama_fp32.onnx) tensor shapes, WebGPU execution provider versus WASM, ORT Web direct, in a lockdown-first worker under the design CSP.
// Records declared shapes, load ms, latency, peak memory, ORT's node-placement log lines (which ops fell back to CPU), and compares WebGPU/WASM outputs.
// Usage: node run-lama.cjs [webgpu] [wasm]
const fs = require('fs'); const path = require('path');
const { session, writeLog, sleep, audit, b64ToF32 } = require('./lib/harness.cjs');
const TMP = path.join(__dirname, 'tmp', 'out');
const IMAGE = 'ext06.jpg';
async function runEp(ep) {
  const res = { ep, image: IMAGE, error: null };
  const S = await session({});
  res.browser = S.browserVersion;
  try {
    res.sw = await S.json('window.uwe.registerSW()');
    await S.startWorker('lama', 'lama-worker', '?csp=worker');
    await sleep(1500); res.memBaseline = S.baseline();
    const logStart = (await S.serverLog()).length; const t0 = Date.now();
    const load = await S.call('lama', 'load', { ep, logLevel: 'verbose' }, 900000);
    if (!load.ok) { res.error = { stage: 'load', ...load.error }; res.consoleTail = ((await S.call('lama', 'consoleLines')).result || {}).lines; return res; }
    res.load = load.result; res.memAfterLoad = S.mem(t0, Date.now());
    const run = await S.call('lama', 'run', { image: IMAGE, reps: 4, returnOutput: true, returnInput: true }, 1800000);
    if (!run.ok) { res.error = { stage: 'run', ...run.error }; res.consoleTail = ((await S.call('lama', 'consoleLines')).result || {}).lines; return res; }
    const r = run.result; fs.mkdirSync(path.join(TMP, 'lama-' + ep), { recursive: true });
    fs.writeFileSync(path.join(TMP, 'lama-' + ep, 'out.f32'), Buffer.from(r.output, 'base64')); fs.writeFileSync(path.join(TMP, 'lama-input.rgba'), Buffer.from(r.input, 'base64')); fs.writeFileSync(path.join(TMP, 'lama-mask.f32'), Buffer.from(r.mask, 'base64'));
    delete r.output; delete r.input; delete r.mask; res.run = r;
    res.memPeakRun = S.mem(t0, Date.now());
    const lines = ((await S.call('lama', 'consoleLines')).result || {}).lines || [];
    res.ortLogLines = lines.filter((l) => /cpu|CPUExecutionProvider|not supported|fallback|assigned|Rerouting|partition|Warning|warn/i.test(l)).slice(0, 60);
    res.ortLogCount = lines.length;
    const d = await S.drain(); const slog = (await S.serverLog()).slice(logStart);
    res.server = { modelBytes: slog.filter((e) => e.path.startsWith('/models/') && e.status < 300).reduce((s, e) => s + e.bytes, 0), ranged: slog.filter((e) => e.range).length, notFound: slog.filter((e) => e.status >= 400).map((e) => e.path) };
    res.csp = { pageViolations: d.pageViolations, workerViolations: d.instLog.filter((x) => x.kind === 'csp-violation') };
    res.workerBehaviour = { workersCreated: d.workersCreated.length, blobUrlsInPage: d.blobUrls.length, inst: d.instLog.filter((x) => x.kind !== 'csp-violation').slice(0, 10) };
    res.lockdown = { calls: d.lockLog.length, blocked: d.lockLog.filter((x) => !x.ok).map((x) => x.url), apis: [...new Set(d.lockLog.map((x) => x.api))] };
    res.netAudit = audit(slog, d);
    res.browserErrors = S.b.errors.slice(0, 10);
  } catch (e) { res.error = { stage: 'harness', message: e.message }; }
  finally { await S.close(); }
  return res;
}
function compare() {
  const out = {}; const a = path.join(TMP, 'lama-webgpu', 'out.f32'), b = path.join(TMP, 'lama-wasm', 'out.f32');
  const inp = path.join(TMP, 'lama-input.rgba'), mk = path.join(TMP, 'lama-mask.f32');
  if (!fs.existsSync(inp) || !fs.existsSync(mk)) return out;
  const rgba = fs.readFileSync(inp); const mask = b64ToF32(fs.readFileSync(mk).toString('base64')); const n = 512 * 512;
  const stats = (f) => { const o = b64ToF32(fs.readFileSync(f).toString('base64')); let known = 0, kc = 0, hole = 0, hc = 0; for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const v = o[c * n + i]; const x = rgba[i * 4 + c]; if (mask[i] === 0) { known += Math.abs(v - x); kc++; } else { hole += Math.abs(v - x); hc++; } } return { o, knownMAE255: known / kc, holeMAEvsInput255: hole / hc }; };
  const sa = fs.existsSync(a) ? stats(a) : null, sb = fs.existsSync(b) ? stats(b) : null;
  if (sa) out.webgpu = { knownMAE: sa.knownMAE255, holeMAEvsInput: sa.holeMAEvsInput255 };
  if (sb) out.wasm = { knownMAE: sb.knownMAE255, holeMAEvsInput: sb.holeMAEvsInput255 };
  if (sa && sb) { let d = 0, mx = 0; for (let i = 0; i < sa.o.length; i++) { const x = Math.abs(sa.o[i] - sb.o[i]); d += x; if (x > mx) mx = x; } out.webgpuVsWasm = { meanAbsDiff255: d / sa.o.length, maxAbsDiff255: mx }; }
  return out;
}
(async () => {
  let eps = process.argv.slice(2); if (!eps.length) eps = ['webgpu', 'wasm'];
  for (const ep of eps) {
    const r = await runEp(ep); r.finishedAt = new Date().toISOString(); writeLog('m0-lama-' + ep + '.json', r);
    console.log(ep, r.error ? 'ERROR ' + JSON.stringify(r.error).slice(0, 600) : 'ok', r.load && Math.round(r.load.loadMs) + ' ms load', r.run && JSON.stringify({ first: Math.round(r.run.firstMs), median: Math.round(r.run.medianMs), dims: r.run.outDims, min: r.run.min, max: r.run.max }), 'peak', r.memPeakRun && r.memPeakRun.total_priv_MB);
  }
  const cmp = compare(); writeLog('m0-lama-compare.json', cmp); console.log(JSON.stringify(cmp));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
