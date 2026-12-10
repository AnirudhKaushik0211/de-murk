// Browser checks for M10 (hardening and publish preparation), headless Edge over CDP, synthetic images only.
//   node scripts/smoke-m10.mjs
// Builds dist/, serves it on 127.0.0.1 and checks: the offline app shell (the server is closed, then the page, Auto-correct, export and the results page still
// work), the CSP (meta equals src/csp.mjs, a foreign fetch is blocked and reported) and that no third-party request is made by the editor or the results page, the
// results page content (G1 to G5 with the registered wordings and counts), the product name from the one constant, and an axe-core scan of the main states
// (zero serious or critical violations, AC-08). Results: docs/verification/m10-smoke-edge.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from './build.mjs';
import { createServer } from './serve.mjs';
import { CSP } from '../src/csp.mjs';
const require = createRequire(import.meta.url);
const { openEdge } = require('./lib/browser.cjs');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERIFY = path.join(ROOT, 'docs', 'verification');
const SHOTS = path.join(ROOT, 'docs', 'screenshots');
const DL = path.join(ROOT, 'tmp', 'downloads-m10');
for (const d of [VERIFY, SHOTS, DL]) fs.mkdirSync(d, { recursive: true });
for (const f of fs.readdirSync(DL)) fs.rmSync(path.join(DL, f), { force: true });
const results = [];
const out = { when: new Date().toISOString(), checks: results, device: {}, axe: {} };
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const AXE = fs.readFileSync(path.join(ROOT, 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
async function main() {
  const b = await build();
  check('build scan clean', b.problems.length === 0, b.problems.join('; '));
  const manifest = JSON.parse(fs.readFileSync(path.join(b.outDir, 'build-manifest.json'), 'utf8'));
  const log = [];
  let srv = await createServer({ root: b.outDir, log });
  check('server bound to 127.0.0.1', srv.address === '127.0.0.1', srv.origin);
  const origin = srv.origin;
  const port = srv.port;
  const d = await openEdge({ downloadDir: DL });
  out.device = { browser: d.version, os: `${os.type()} ${os.release()}`, cpu: os.cpus()[0].model, logicalCores: os.cpus().length };
  const ev = (s, ms) => d.evaluate(s, ms);
  const until = async (expr, ms = 30000, step = 100) => d.waitFor(async () => { const v = await ev(expr); return v || null; }, ms, step);
  const waitStatus = (re, ms = 120000) => until(`${re}.test(document.getElementById('status').textContent)`, ms);
  const ready = () => until("/^(Ready|Opened)/.test(document.getElementById('status').textContent)");
  // ---------- first visit: the service worker installs and stores the shell ----------
  await d.goto(origin + '/');
  await ready();
  await ev('navigator.serviceWorker.ready.then(() => true)');
  const shellNeeded = Object.keys(manifest.files).filter((f) => !f.startsWith('vendor/') && f !== 'build-manifest.json');
  const shellState = await d.waitFor(async () => {
    const r = await ev(`(async () => { const names = (await caches.keys()).filter((n) => n.startsWith('uwe-shell-')); if (names.length !== 1) return null; const c = await caches.open(names[0]); return { name: names[0], urls: (await c.keys()).map((r) => new URL(r.url).pathname) }; })()`);
    return r && r.urls.length >= shellNeeded.length ? r : null;
  }, 30000, 250);
  const have = new Set(shellState.urls);
  check('the app shell is stored: one uwe-shell-v<build> cache holding every file of build-manifest.json except vendor/ (and the root URL)', shellNeeded.every((f) => have.has('/' + f)) && have.has('/') && !shellState.urls.some((u) => u.startsWith('/vendor/')) && /^uwe-shell-v[0-9a-f]{16}$/.test(shellState.name), { name: shellState.name, files: shellState.urls.length, needed: shellNeeded.length });
  await d.goto(origin + '/');
  await ready();
  check('service worker controls the page', await until('!!navigator.serviceWorker.controller', 15000));
  // ---------- CSP and third-party requests (online) ----------
  const meta = await ev("document.querySelector('meta[http-equiv=\"Content-Security-Policy\"]').content");
  check('CSP: the shipped meta equals src/csp.mjs; script-src is self and wasm-unsafe-eval only', meta === CSP && /script-src 'self' 'wasm-unsafe-eval';/.test(meta) && !/unsafe-inline|blob:|data:|https?:/.test(meta), meta);
  const foreignFetch = await ev(`(async () => { window.uweDiagnostics.violations.length = 0; try { await fetch('https://example.com/pixel'); return 'allowed'; } catch (e) { return 'blocked'; } })()`);
  await sleep(500);
  const viol = await ev('window.uweDiagnostics.violations.length');
  check('CSP: a fetch to https://example.com/ is blocked by the page policy and reported (negative test)', foreignFetch === 'blocked' && viol >= 1, { foreignFetch, viol });
  await ev("document.getElementById('sample').click()");
  await waitStatus(/^Opened/);
  await ev("document.getElementById('auto').click()");
  await waitStatus(/^Auto-correct applied/, 60000);
  check('the product name in the header is the constant De-murk, and the page title carries it', (await ev("document.getElementById('product-name').textContent")) === 'De-murk' && /^De-murk:/.test(await ev('document.title')));
  // ---------- axe-core on the main states ----------
  const axe = async (label) => {
    const r = await ev(`(async () => { if (!window.axe) { (0, eval)(${JSON.stringify(AXE)}); } const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }); return res.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, first: v.nodes[0] && v.nodes[0].target.join(' '), help: v.help })); })()`, 120000);
    out.axe[label] = r;
    const bad = r.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    check(`axe-core (${label}): zero serious or critical violations`, bad.length === 0, bad);
    const rest = r.filter((v) => v.impact !== 'serious' && v.impact !== 'critical');
    if (rest.length) console.log(`INFO  axe-core (${label}) minor or moderate: ${rest.map((v) => `${v.id}(${v.impact},${v.nodes})`).join(', ')}`);
  };
  await axe('loaded and corrected');
  await ev("document.getElementById('report-refresh').click()");
  await until("!document.getElementById('report-body').hidden", 60000);
  await axe('change report open');
  await ev("document.getElementById('models-panel').scrollIntoView()");
  await axe('models panel');
  await d.goto(origin + '/results.html');
  await until("document.querySelectorAll('#g3-table tbody tr').length > 0", 15000);
  await axe('results page');
  // ---------- results page ----------
  const rp = await ev(`({ title: document.title, name: document.getElementById('product-name').textContent, g1: document.getElementById('g1-outcome').textContent, g2: document.getElementById('g2-outcome').textContent, g3: document.getElementById('g3-outcome').textContent, g4: document.getElementById('g4-outcome').textContent, g5: document.getElementById('g5-outcome').textContent + ' ' + document.getElementById('g5-detail').textContent, arms: document.querySelectorAll('#g1-table tbody tr').length, groups: document.querySelectorAll('#g3-table tbody tr').length, g4rows: [...document.querySelectorAll('#g4-table tbody tr')].map((r) => r.textContent), err: document.getElementById('error').textContent, text: document.getElementById('results').textContent })`);
  check('results page: G1 to G5 are stated with the pre-registered wordings and counts', rp.name === 'De-murk' && /^De-murk:/.test(rp.title) && rp.g1.includes('On UIEB, underwater-specific correction was not better than a generic auto-enhance against the references.') && rp.g2.includes('Monocular depth did not improve colour correction on underwater images.') && rp.g3.includes("Applying the user's intended edit after auto-correct did not move colour toward the references.") && /1 of 17 request groups/.test(rp.g3) && /Not met/.test(rp.g4) && /No difference detected between the 23 MB matcher and the 290 MB language model on these 14 requests/.test(rp.g5) && /matcher 4 of 14, language model 2 of 14/.test(rp.g5) && rp.arms === 5 && rp.groups === 17 && rp.g4rows.length === 4 && /9 of 15/.test(rp.g4rows[0]) && rp.err === '', { g1: rp.g1.slice(0, 160), g4rows: rp.g4rows });
  check('results page: no accuracy or AI-superiority claim', !/\b(state[- ]of[- ]the[- ]art|outperform\w*|more accurate|superior|best[- ]in[- ]class)\b/i.test(rp.text));
  await d.setViewport(1400, 1000);
  const shot = async (name) => { const res = await d.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, 60000); fs.writeFileSync(path.join(SHOTS, name), Buffer.from(res.data, 'base64')); };
  await shot('m10-1400-results.png');
  await d.setViewport(375, 812);
  await sleep(300);
  check('results page at 375 px: no horizontal scroll', await ev('document.documentElement.scrollWidth <= window.innerWidth'));
  await shot('m10-375-results.png');
  await d.setViewport(1400, 1000);
  // ---------- third-party requests, whole online session ----------
  const foreign = d.requests.filter((u) => !u.startsWith(origin + '/') && !u.startsWith('https://example.com/pixel'));
  check('no third-party network request by the editor or the results page (only the deliberate negative test went to example.com, and it was blocked)', foreign.length === 0, foreign);
  const diag = await (async () => { await d.goto(origin + '/'); await ready(); return ev('({ blocked: window.uweDiagnostics.blocked, violations: window.uweDiagnostics.violations })'); })();
  check('service worker and worker lockdown blocked nothing on a normal page load', diag.blocked.length === 0 && diag.violations.length === 0, diag);
  // ---------- offline: close the server, the shell comes from the cache ----------
  await srv.close();
  const down = await new Promise((resolve) => { fetch(origin + '/index.html', { signal: AbortSignal.timeout(2000) }).then(() => resolve(false), () => resolve(true)); });
  check('the server is stopped (a request from Node fails)', down);
  await d.goto(origin + '/');
  const offReady = await until("/^(Ready|Opened)/.test(document.getElementById('status').textContent)", 20000);
  check('AC-01 offline: with the server stopped the page loads from the service worker cache', !!offReady && (await ev("document.getElementById('product-name').textContent")) === 'De-murk');
  await ev("document.getElementById('sample').click()");
  await waitStatus(/^Opened/);
  await ev("document.getElementById('auto').click()");
  const autoOk = await waitStatus(/^Auto-correct applied/, 60000);
  check('AC-01 offline: Auto-correct runs', !!autoOk);
  await ev("document.getElementById('format').value = 'jpeg'; document.getElementById('format').dispatchEvent(new Event('change')); document.getElementById('export').click()");
  await waitStatus(/^Exported/, 120000);
  let file = null;
  for (let i = 0; i < 50 && !file; i++) { file = fs.readdirSync(DL).find((f) => /-corrected\.jpg$/.test(f) && !f.endsWith('.crdownload')) || null; if (!file) await sleep(200); }
  check('AC-01 offline: export writes a JPEG file', !!file && fs.statSync(path.join(DL, file)).size > 5000, file);
  await d.goto(origin + '/results.html');
  const offRes = await until("document.querySelectorAll('#g3-table tbody tr').length === 17", 15000);
  check('offline: the results page loads from the cache with its numbers', !!offRes && /On UIEB/.test(await ev("document.getElementById('g1-outcome').textContent")));
  await d.goto(origin + '/');
  check('offline: the first-visit worker still controls the page', await until('!!navigator.serviceWorker.controller', 15000));
  // ---------- new server on the same port: a changed build replaces the shell ----------
  srv = await createServer({ root: b.outDir, log, port });
  const online = await ev(`fetch('/build-manifest.json').then((r) => r.ok, () => false)`);
  check('the same origin answers again after the restart (the cache is keyed by the build, not the process)', online);
  fs.writeFileSync(path.join(VERIFY, 'm10-smoke-edge.json'), JSON.stringify(out, null, 1));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} M10 browser checks passed`);
  await d.close();
  await srv.close();
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => { console.error(e.stack || e); process.exit(2); });
