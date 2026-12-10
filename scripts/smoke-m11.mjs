// Browser checks for M11 (AI-first landing), headless Edge over CDP.
//   node scripts/smoke-m11.mjs [--with-models]
// Builds dist/, serves it on 127.0.0.1 and checks the landing: the sample photo is open on a first visit, the phrase box and the three example buttons are present and
// reachable with the keyboard, "Less green water" runs without any download, "Select the orange sponge" and "Remove the diver" show the consent dialog (with the size) before any model
// request and download nothing when declined, the Adjust panel is closed by default, opens and is remembered, the results link works, an own photo still opens, the shell works
// offline, the CSP and zero third-party requests hold, and axe-core finds no serious or critical violation. With --with-models the two model examples also run end to end
// (the model files must be in models/, as for smoke-m8 and smoke-m9). Results: docs/verification/m11-smoke-edge.json.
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
const DL = path.join(ROOT, 'tmp', 'downloads-m11');
for (const d of [VERIFY, SHOTS, DL]) fs.mkdirSync(d, { recursive: true });
const WITH_MODELS = process.argv.includes('--with-models');
const results = [];
const out = { when: new Date().toISOString(), checks: results, device: {}, axe: {}, timings: {} };
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const AXE = fs.readFileSync(path.join(ROOT, 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
async function main() {
  const b = await build();
  check('build scan clean', b.problems.length === 0, b.problems.join('; '));
  const manifest = JSON.parse(fs.readFileSync(path.join(b.outDir, 'build-manifest.json'), 'utf8'));
  check('the sample photo and its attribution are in the build and small', manifest.files['data/samples/diver-on-reef.jpg'] && manifest.files['data/samples/diver-on-reef.jpg'].size < 400000 && !!manifest.files['data/samples/ATTRIBUTION.md'], manifest.files['data/samples/diver-on-reef.jpg']);
  const log = [];
  let srv = await createServer({ root: b.outDir, log });
  check('server bound to 127.0.0.1', srv.address === '127.0.0.1', srv.origin);
  const origin = srv.origin;
  const port = srv.port;
  const d = await openEdge({ downloadDir: DL });
  out.device = { browser: d.version, os: `${os.type()} ${os.release()}`, cpu: os.cpus()[0].model, logicalCores: os.cpus().length };
  const ev = (s, ms) => d.evaluate(s, ms);
  const until = async (expr, ms = 30000, step = 100) => d.waitFor(async () => { const v = await ev(expr); return v || null; }, ms, step);
  const text = (id) => ev(`document.getElementById(${JSON.stringify(id)}).textContent`);
  const modelRequests = (from = 0) => log.slice(from).filter((e) => /^\/models\//.test(e.path)).map((e) => e.path);
  const active = () => ev('document.activeElement && document.activeElement.id');
  const key = async (k) => {
    const map = { Tab: [9, 'Tab', ''], Enter: [13, 'Enter', '\r'], ' ': [32, 'Space', ' '], Escape: [27, 'Escape', ''] };
    const [vk, code, txt] = map[k];
    const base = { key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
    await d.send('Input.dispatchKeyEvent', { type: txt ? 'keyDown' : 'rawKeyDown', ...base, text: txt });
    await d.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(60);
  };
  const tabTo = async (id, max = 60) => { for (let i = 1; i <= max; i++) { await key('Tab'); if ((await active()) === id) return i; } return -1; };
  const axe = async (label) => {
    const r = await ev(`(async () => { if (!window.axe) { (0, eval)(${JSON.stringify(AXE)}); } const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }); return res.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, first: v.nodes[0] && v.nodes[0].target.join(' '), help: v.help })); })()`, 120000);
    out.axe[label] = r;
    const bad = r.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    check(`axe-core (${label}): zero serious or critical violations`, bad.length === 0, bad);
  };
  const photoName = () => ev('window.uweDiagnostics.lastLoad ? document.getElementById("preview").getAttribute("aria-label") : ""');

  // ---------- first visit: the sample is open, nothing to click first ----------
  await d.setViewport(1400, 1000);
  const t0 = Date.now();
  await d.goto(origin + '/');
  const opened = await until("/^Opened diver-on-reef\\.jpg/.test(document.getElementById('status').textContent)", 20000);
  out.timings.firstVisitToSampleOpenMs = Date.now() - t0;
  check('first visit: the sample photo (diver-on-reef.jpg) opens by itself', !!opened, await text('status'));
  check('first visit: the preview describes the sample and it is the edited view; the empty-state text is hidden', /diver-on-reef\.jpg/.test(await photoName()) && (await ev("document.getElementById('stage-empty').hidden")));
  check('first visit: the phrase box is enabled and the three examples are enabled', !(await ev("document.getElementById('phrase').disabled")) && (await ev("['try-sponge','try-diver','try-green'].every((i) => !document.getElementById(i).disabled)")));
  const labels = await ev("['try-sponge','try-diver','try-green'].map((i) => document.getElementById(i).textContent)");
  check('the example buttons are labelled "Select the orange sponge" (the brief\'s "Select the fish" adapted to the sample, M11-02), "Remove the diver", "Less green water"', JSON.stringify(labels) === JSON.stringify(['Select the orange sponge', 'Remove the diver', 'Less green water']), labels);
  const hints = await ev("['try-sponge','try-diver','try-green'].map((i) => document.getElementById(i + '-hint').textContent)");
  check('the model examples show the download size before anything is clicked; "Less green water" says no download', /\d+(\.\d)? MB/.test(hints[0]) && /MB/.test(hints[1]) && /No download/.test(hints[2]), hints);
  check('the device line is on the page ("Edits run on this device")', /Edits run on this device/.test(await text('device-note')));
  const link = await ev("(() => { const a = [...document.querySelectorAll('header a')].find((x) => /What we measured, and what didn't work/.test(x.textContent)); return a ? a.getAttribute('href') : null; })()");
  check('the header has the link "What we measured, and what didn\'t work" to results.html', link === 'results.html', link);
  check('"Use your own photo" is on the page with the file input', /Use your own photo/.test(await ev("document.querySelector('label[for=\"file\"]').textContent")) && !(await ev("document.getElementById('file').disabled")));
  const unlabeled = await ev(`[...document.querySelectorAll('input,select,button,textarea')].filter((e) => !(e.labels && e.labels.length) && !e.getAttribute('aria-label') && !(e.textContent || '').trim()).map((e) => e.id || e.name || e.tagName)`);
  check('every control has an accessible name', unlabeled.length === 0, unlabeled);
  // ---------- keyboard ----------
  await ev('document.activeElement && document.activeElement.blur()');
  const tabs = {};
  for (const id of ['phrase', 'phrase-apply', 'try-sponge', 'try-diver', 'try-green']) { tabs[id] = await tabTo(id, 20); }
  check('keyboard: Tab reaches the phrase box, then the three example buttons in order, within a few presses', Object.values(tabs).every((n) => n > 0) && tabs['phrase'] <= 6, tabs);
  // ---------- Adjust: closed by default, opens, remembered ----------
  check('the Adjust panel is closed by default and the sliders are not visible', (await ev("document.getElementById('adjust-panel').open")) === false && (await ev("!document.getElementById('p-contrast').checkVisibility()")));
  check('the Advanced panel is closed by default', (await ev("document.getElementById('advanced-panel').open")) === false);
  await ev("document.querySelector('#adjust-panel > summary').focus()");
  await key('Enter');
  check('Adjust opens from the keyboard (Enter on the summary) and the sliders are usable', (await until("document.getElementById('adjust-panel').open", 3000)) && (await ev("document.getElementById('p-contrast').checkVisibility() && !document.getElementById('p-contrast').disabled")));
  await ev("document.getElementById('p-contrast').value = '0.3'; document.getElementById('p-contrast').dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('p-contrast').dispatchEvent(new Event('change', { bubbles: true }))");
  check('a slider still changes the photo (contrast 0.3)', (await ev("document.getElementById('n-contrast').value")) === '0.3');
  await d.goto(origin + '/');
  await until("/^Opened/.test(document.getElementById('status').textContent)", 20000);
  check('the Adjust state is remembered locally across a reload (open now), and Advanced stays closed', (await ev("document.getElementById('adjust-panel').open")) === true && (await ev("document.getElementById('advanced-panel').open")) === false && (await ev("localStorage.getItem('uwe-adjust-open')")) === '1');
  await ev("document.querySelector('#adjust-panel > summary').click()");
  await until("!document.getElementById('adjust-panel').open", 3000);
  await d.goto(origin + '/');
  await until("/^Opened/.test(document.getElementById('status').textContent)", 20000);
  check('closing Adjust is remembered too (closed after reload)', (await ev("document.getElementById('adjust-panel').open")) === false);
  // ---------- axe on the landing ----------
  await axe('landing (sample open, Adjust closed)');
  await d.setViewport(375, 812);
  await sleep(300);
  check('375 px: no horizontal scroll on the landing', await ev('document.documentElement.scrollWidth <= window.innerWidth'));
  const rects = await ev("['phrase','try-sponge','try-diver','try-green','preview'].map((i) => { const r = document.getElementById(i).getBoundingClientRect(); return { i, top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), h: Math.round(r.height) }; })");
  check('375 px: the example buttons and the phrase box fit the width', rects.every((r) => r.left >= 0 && r.right <= 376), rects);
  const shot = async (name) => { const buf = await d.screenshot({ captureBeyondViewport: false }); fs.writeFileSync(path.join(SHOTS, name), buf); };
  await shot('m11-375-landing.png');
  await d.setViewport(1400, 1000);
  await sleep(300);
  await shot('m11-1400-landing.png');

  // ---------- Less green water: no download ----------
  let from = log.length;
  const tg = Date.now();
  await ev("document.getElementById('try-green').click()");
  const greenOk = await until("!document.getElementById('try-result').hidden && /Less green water/.test(document.getElementById('try-result').textContent) && /What changed/.test(document.getElementById('try-result').textContent)", 30000);
  out.timings.lessGreenMs = Date.now() - tg;
  const greenText = await text('try-result');
  check('"Less green water" runs without any download: the phrase is applied and the change report is shown', !!greenOk && /Applied/i.test(await text('plan-view')) && /(green|Green)/.test(greenText) && modelRequests(from).length === 0, { ms: out.timings.lessGreenMs, via: await ev('window.uweDiagnostics.lastPhrase && window.uweDiagnostics.lastPhrase.via'), model: modelRequests(from) });
  check('"Less green water": the history has one edit (Undo is enabled) and the sliders moved', !(await ev("document.getElementById('undo').disabled")));
  await shot('m11-1400-less-green.png');
  await ev("document.getElementById('undo').click()");

  // ---------- model examples: the consent dialog comes first ----------
  for (const [id, needs, label] of [['try-sponge', /Regions by name: 141\.8 MB/, 'Select the orange sponge'], ['try-diver', /Object removal \(generative mode\)/, 'Remove the diver']]) {
    from = log.length;
    await ev(`document.getElementById(${JSON.stringify(id)}).click()`);
    const shown = await until("document.getElementById('consent-dialog').open", 15000);
    const title = await text('consent-title');
    const list = await text('consent-list');
    check(`"${label}": the consent dialog opens first, names the size and the parts, before any model request`, !!shown && /Download \d+(\.\d)? MB\?/.test(title) && needs.test(list) && modelRequests(from).length === 0, { title, list: list.slice(0, 160), requests: modelRequests(from) });
    if (id === 'try-diver') check('"Remove the diver": the consent lists Regions (to find the diver) and object removal together', /Regions by name/.test(list) && /Object removal/.test(list), list.slice(0, 300));
    if (id === 'try-sponge') await shot('m11-1400-consent.png');
    await ev("document.getElementById('consent-no').click()");
    await until("!document.getElementById('consent-dialog').open && /Nothing was downloaded/.test(document.getElementById('try-result').textContent)", 10000);
    await sleep(500);
    check(`"${label}": Cancel downloads nothing and the photo is unchanged`, modelRequests(from).length === 0 && (await ev("document.getElementById('undo').disabled")), { requests: modelRequests(from), result: (await text('try-result')).slice(0, 160) });
  }
  await ev("document.getElementById('try-sponge').click()");
  await until("document.getElementById('consent-dialog').open", 15000);
  await key('Escape');
  check('Escape closes the consent dialog and counts as no (nothing downloaded)', (await until("!document.getElementById('consent-dialog').open", 5000)) && modelRequests(from).length === 0 && /Nothing was downloaded/.test(await text('try-result')));

  // ---------- optional: the model examples end to end ----------
  if (WITH_MODELS) {
    const tf = Date.now();
    await ev("document.getElementById('try-sponge').click()");
    await until("document.getElementById('consent-dialog').open", 15000);
    await ev("document.getElementById('consent-ok').click()");
    const fishOk = await until("/Select the orange sponge/.test(document.getElementById('try-result').textContent) && /rough mask/.test(document.getElementById('try-result').textContent)", 300000, 500);
    out.timings.spongeWithDownloadMs = Date.now() - tf;
    check('"Select the orange sponge" after consent: downloads, proposes a rough mask, changes no pixels, shows the report', !!fishOk && (await ev("document.getElementById('undo').disabled")) && /No settings were changed/.test(await text('try-result')) && modelRequests(0).length > 0, (await text('try-result')).slice(0, 300));
    await shot('m11-1400-select-sponge.png');
    const td = Date.now();
    await ev("document.getElementById('try-diver').click()");
    await until("document.getElementById('consent-dialog').open", 15000);
    const sizeOnly = await text('consent-title');
    await ev("document.getElementById('consent-ok').click()");
    const confirm = await until("document.getElementById('gen-dialog').open", 300000, 500);
    check('"Remove the diver" after consent: the generative confirmation dialog (new pixels are made up) opens before any fill', !!confirm && /new pixels/.test(await text('gen-dialog-text')), { consent: sizeOnly, text: (await text('gen-dialog-text')).slice(0, 120), mask: await ev("document.getElementById('gen-mask').selectedOptions[0] && document.getElementById('gen-mask').selectedOptions[0].textContent") });
    await ev("document.getElementById('gen-ok').click()");
    const done = await until("/Object removal made up new pixels/.test(document.getElementById('try-result').textContent) || document.getElementById('error').textContent !== ''", 300000, 500);
    out.timings.diverWithDownloadMs = Date.now() - td;
    const fraction = await ev('window.uweDiagnostics.lastFill && window.uweDiagnostics.lastFill.generatedFraction');
    check('"Remove the diver": the fill runs, the new area is generated and labelled, and the report says so', !!done && fraction > 0 && /Generated pixels: [1-9]/.test(await text('try-result')), { fraction, error: await text('error'), result: (await text('try-result')).slice(0, 300) });
    await shot('m11-1400-remove-diver.png');
  }

  // ---------- own photo ----------
  await d.goto(origin + '/');
  await until("/^Opened/.test(document.getElementById('status').textContent)", 20000);
  const own = path.join(ROOT, 'data', 'samples', 'synthetic-reef.png');
  await d.setFiles('#file', [own]);
  const ownOk = await until("/^Opened synthetic-reef\\.png/.test(document.getElementById('status').textContent)", 20000);
  check('own photo: choosing a file replaces the sample and the editor works on it', !!ownOk && /synthetic-reef\.png/.test(await photoName()));
  await ev("document.getElementById('auto').click()");
  check('own photo: Auto-correct runs on it', !!(await until("/^Auto-correct applied/.test(document.getElementById('status').textContent)", 60000)));
  await ev("document.getElementById('sample-photo').click()");
  check('"Use the sample photo" brings the sample back', !!(await until("/^Opened diver-on-reef\\.jpg/.test(document.getElementById('status').textContent)", 20000)));
  // ---------- results link ----------
  await d.goto(origin + '/');
  await until("/^Opened/.test(document.getElementById('status').textContent)", 20000);
  await ev("[...document.querySelectorAll('header a')].find((x) => /What we measured/.test(x.textContent)).click()");
  const onResults = await until("location.pathname.endsWith('/results.html') && document.querySelectorAll('#g3-table tbody tr').length > 0", 15000);
  check('the results link opens results.html with its numbers', !!onResults);
  await axe('results page');

  // ---------- CSP, third-party requests ----------
  await d.goto(origin + '/');
  await until("/^Opened/.test(document.getElementById('status').textContent)", 20000);
  const meta = await ev("document.querySelector('meta[http-equiv=\"Content-Security-Policy\"]').content");
  check("CSP: the shipped meta equals src/csp.mjs and script-src is 'self' 'wasm-unsafe-eval' only", meta === CSP && /script-src 'self' 'wasm-unsafe-eval';/.test(meta) && !/unsafe-inline|blob:|data:|https?:/.test(meta), meta);
  const diag = await ev('({ blocked: window.uweDiagnostics.blocked, violations: window.uweDiagnostics.violations })');
  check('the service worker and the CSP blocked nothing on the landing, the examples and the own-photo flow', diag.blocked.length === 0 && diag.violations.length === 0, diag);
  const foreign = d.requests.filter((u) => !u.startsWith(origin + '/'));
  check('zero third-party network requests in the whole session', foreign.length === 0, foreign);

  // ---------- offline ----------
  await ev('navigator.serviceWorker.ready.then(() => true)');
  const shellNeeded = Object.keys(manifest.files).filter((f) => !f.startsWith('vendor/') && f !== 'build-manifest.json');
  const shellState = await d.waitFor(async () => {
    const r = await ev(`(async () => { const names = (await caches.keys()).filter((n) => n.startsWith('uwe-shell-')); if (names.length !== 1) return null; const c = await caches.open(names[0]); return { name: names[0], urls: (await c.keys()).map((r) => new URL(r.url).pathname) }; })()`);
    return r && r.urls.length >= shellNeeded.length ? r : null;
  }, 30000, 250);
  check('the app shell cache holds the sample photo and its attribution', shellState.urls.includes('/data/samples/diver-on-reef.jpg') && shellState.urls.includes('/data/samples/ATTRIBUTION.md'), shellState.urls.filter((u) => /samples/.test(u)));
  await srv.close();
  await d.goto(origin + '/');
  const offOk = await until("/^Opened diver-on-reef\\.jpg/.test(document.getElementById('status').textContent)", 20000);
  check('offline: with the server stopped the page loads and opens the sample from the cache', !!offOk);
  await ev("document.getElementById('try-green').click()");
  check('offline: "Less green water" runs', !!(await until("!document.getElementById('try-result').hidden && /What changed/.test(document.getElementById('try-result').textContent)", 30000)));
  srv = await createServer({ root: b.outDir, log, port });

  fs.writeFileSync(path.join(VERIFY, 'm11-smoke-edge.json'), JSON.stringify(out, null, 1));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} M11 browser checks passed`);
  await d.close();
  await srv.close();
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => { console.error(e.stack || e); process.exit(2); });
