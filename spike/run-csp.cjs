'use strict';
// M0 item 4: CSP needs, blob: workers, service-worker interception of dedicated-worker requests, lockdown behaviour, net-allowlist.
// Part 1 (this script): negative tests and policy variants with the lightest library (MiniLM on ORT Web WASM) and a scripted probe worker.
// Part 2 (evidence from run-models / run-llm / run-lama logs): per-library netAudit comparing server, service worker and lockdown views.
// Nothing leaves the machine: https://example.com/ is blocked at network level through CDP (setBlockedURLs) so a failed gate cannot egress; the checks look for the gate's own marker (uwe-blocked).
const { session, writeLog, sleep } = require('./lib/harness.cjs');

async function probeRun(label, workerQs) {
  const S = await session({});
  const out = { label, workerQs };
  try {
    // cross-origin target that stays on this machine: localhost:<port> is a different origin from 127.0.0.1:<port> but the same loopback server, so any leak is visible in the server log and nothing reaches the internet.
    const cross = 'http://localhost:' + S.srv.port + '/app/__cross-origin-probe';
    out.crossUrl = cross;
    out.sw = await S.json('window.uwe.registerSW()');
    await S.startWorker('tf', 'tf-worker', workerQs);
    out.probe = (await S.call('tf', 'probe', { url: cross, ws: 'ws://localhost:' + S.srv.port + '/app/__ws-probe' })).result;
    await sleep(800);
    const d = await S.drain();
    out.pageReceivedSwBlocked = d.blocked.map((b) => b.url);
    out.pageReceivedLockdownReports = d.lockLog.filter((x) => !x.ok).map((x) => x.api + ' ' + x.url);
    out.swSawCross = d.swLog.filter((x) => /__cross-origin-probe|__ws-probe/.test(x.url)).map((x) => ({ url: x.url, allowed: x.allowed, mode: x.mode }));
    out.serverReceivedCross = (await S.serverLog()).filter((e) => /__cross-origin-probe|__ws-probe/.test(e.path)).map((e) => e.method + ' ' + e.path + ' ' + e.status);
    out.violations = d.instLog.filter((x) => x.kind === 'csp-violation');
    out.cdpRequestsCross = S.b.requests.filter((u) => /__cross-origin-probe|__ws-probe/.test(u));
  } catch (e) { out.error = e.message; } finally { await S.close(); }
  return out;
}
async function pageProbe() {
  const S = await session({});
  const out = { label: 'page fetch to example.com under the design CSP' };
  try {
    await S.b.setBlocked(['https://example.com/*']);
    out.result = await S.json("fetch('https://example.com/').then(()=>'resolved', e=>'rejected: '+e.message)");
    await sleep(500);
    const d = await S.drain(); out.pageViolations = d.pageViolations;
  } catch (e) { out.error = e.message; } finally { await S.close(); }
  return out;
}
async function policyVariant(label, qs, loadArgs) {
  const S = await session({});
  const out = { label, qs, loadArgs };
  try {
    out.sw = await S.json('window.uwe.registerSW()');
    await S.startWorker('tf', 'tf-worker', qs);
    const r = await S.call('tf', 'embedLoad', loadArgs || { device: 'wasm' });
    out.load = r.ok ? { ok: true, loadMs: Math.round(r.result.loadMs) } : { ok: false, error: r.error.message };
    if (r.ok) { const e = await S.call('tf', 'embedRun', { texts: ['hello'], reps: 1 }); out.run = e.ok ? 'ok' : e.error.message; }
    await sleep(500);
    const d = await S.drain();
    out.violations = d.instLog.filter((x) => x.kind === 'csp-violation'); out.otherInst = d.instLog.filter((x) => x.kind !== 'csp-violation').map((x) => x.kind + ' ' + JSON.stringify(x.detail).slice(0, 120));
    out.blobUrlsInPage = d.blobUrls.length; out.workersCreatedByPage = d.workersCreated.map((w) => w.url);
    out.browserErrors = S.b.errors.slice(0, 5);
  } catch (e) { out.error = e.message; } finally { await S.close(); }
  return out;
}
(async () => {
  const res = { startedAt: new Date().toISOString() };
  // GitHub Pages sends no CSP header on worker scripts, so the Pages-like cases use no ?csp= parameter.
  res.swLayerAlone = await probeRun('Pages-like: no worker CSP header, lockdown disabled (lock=off): service worker gate alone', '?lock=off');
  res.lockdownOn = await probeRun('Pages-like: no worker CSP header, lockdown first, service worker present', '');
  res.headerCspOnly = await probeRun('worker script served WITH the design CSP header, lockdown disabled', '?csp=worker&lock=off');
  res.pageCsp = await pageProbe();
  res.variants = [];
  res.variants.push(await policyVariant('design worker CSP (script-src self wasm-unsafe-eval; worker-src self; connect-src self)', '?csp=worker'));
  res.variants.push(await policyVariant('worker CSP WITHOUT wasm-unsafe-eval', '?csp=workerNoWasmEval'));
  res.variants.push(await policyVariant('worker CSP with ORT proxy worker enabled (env.wasm.proxy=true), worker-src self only', '?csp=worker', { device: 'wasm', proxy: true }));
  res.variants.push(await policyVariant('same, worker-src self blob:', '?csp=workerBlob', { device: 'wasm', proxy: true }));
  writeLog('m0-csp-sw.json', res);
  const brief = (o) => JSON.stringify(o).slice(0, 700);
  console.log('SW alone:', brief(res.swLayerAlone)); console.log('Header CSP only:', brief(res.headerCspOnly)); console.log('Lockdown:', brief(res.lockdownOn)); console.log('Page:', brief(res.pageCsp));
  for (const v of res.variants) console.log('Variant:', v.label, brief({ load: v.load, run: v.run, violations: v.violations, other: v.otherInst, err: v.error }));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });


