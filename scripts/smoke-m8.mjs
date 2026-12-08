// Browser checks for M8 (Standard level), headless Edge over CDP, synthetic images only.
//   node scripts/smoke-m8.mjs [--no-shots]
// Builds dist/, serves it on 127.0.0.1 (models from the git-ignored models/ folder) with a request log, and checks: no model request before consent; the
// consent dialog (exact sizes, licences, purposes); cancel and resume; the matcher on loose wording (accept, ask, refuse) and its agreement with the Node
// dev run; the depth switch; text-prompted masks feeding a pending region edit; offline use after download (no request reaches the server for models or
// the runtime); Cache Storage names; EXIF still stripped; zero off-origin requests; removal. Results: docs/verification/m8-smoke-edge.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { build } from './build.mjs';
import { createServer } from './serve.mjs';
import { makeScene, underwater } from './lib/synth.mjs';
import { encodePng } from './lib/png.mjs';
const require = createRequire(import.meta.url);
const { openEdge } = require('./lib/browser.cjs');
const { startSampler } = require('./lib/mem.cjs');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'docs', 'screenshots');
const VERIFY = path.join(ROOT, 'docs', 'verification');
const TMP = path.join(ROOT, 'tmp');
const DL = path.join(TMP, 'downloads-m8');
for (const d of [SHOTS, VERIFY, DL]) fs.mkdirSync(d, { recursive: true });
for (const f of fs.readdirSync(DL)) fs.rmSync(path.join(DL, f), { force: true });
const NO_SHOTS = process.argv.includes('--no-shots');
const results = [];
const out = { when: new Date().toISOString(), checks: results, timings: {}, memory: {}, device: {} };
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : ''}`); };
const info = (name, detail) => { results.push({ name, ok: true, info: true, detail }); console.log(`INFO  ${name}  ${JSON.stringify(detail).slice(0, 400)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hasBytes = (buf, s) => buf.includes(Buffer.from(s, 'latin1'));
function exifJpeg() {
  const img = underwater(makeScene(480, 320), { beta: [0.4, 0.08, 0.04], B: [0.02, 0.24, 0.38], z0: 2.0, gz: 1.4, gx: 0.3 });
  const plain = Buffer.from(jpeg.encode({ width: img.width, height: img.height, data: Buffer.from(img.data.buffer) }, 92).data);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from('4d4d002a00000008', 'hex'), Buffer.from('UWE-EXIF-CANARY GPS-CANARY 52.5200N 13.4050E\0', 'latin1')]);
  const seg = Buffer.alloc(4 + body.length); seg[0] = 0xff; seg[1] = 0xe1; seg.writeUInt16BE(body.length + 2, 2); body.copy(seg, 4);
  return Buffer.concat([plain.subarray(0, 2), seg, plain.subarray(2)]);
}
async function main() {
  const b = await build();
  check('build scan clean', b.problems.length === 0, b.problems.join('; '));
  const log = [];
  const srv = await createServer({ root: b.outDir, log });
  check('server bound to 127.0.0.1', srv.address === '127.0.0.1', srv.origin);
  const origin = srv.origin;
  const d = await openEdge({ downloadDir: DL });
  const sampler = startSampler(d.dir, 250);
  out.device = { browser: d.version, os: `${os.type()} ${os.release()}`, cpu: os.cpus()[0].model, logicalCores: os.cpus().length, memoryGB: Math.round(os.totalmem() / 2 ** 30) };
  const ev = (s, ms) => d.evaluate(s, ms);
  const until = async (expr, ms = 30000, step = 100) => d.waitFor(async () => { const v = await ev(expr); return v || null; }, ms, step);
  const status = () => ev("document.getElementById('status').textContent");
  const waitStatus = (re, ms = 120000) => until(`${re}.test(document.getElementById('status').textContent)`, ms);
  const ready = () => until("/^(Ready|Opened)/.test(document.getElementById('status').textContent)");
  const reloadNormal = async () => { await d.goto(origin + '/'); await ready(); };
  const serverPaths = (from = 0) => log.slice(from).map((e) => e.path);
  const modelHits = (from = 0) => serverPaths(from).filter((p) => p.startsWith('/models/') || p.startsWith('/vendor/transformers/'));
  const shotEls = async (name, ids) => {
    if (NO_SHOTS) return;
    const r = await ev(`(() => { const rs = ${JSON.stringify(ids)}.map((i) => document.getElementById(i).getBoundingClientRect()); const x = Math.max(0, Math.min(...rs.map((q) => q.left)) + scrollX - 8); const y = Math.max(0, Math.min(...rs.map((q) => q.top)) + scrollY - 8); const x2 = Math.max(...rs.map((q) => q.right)) + scrollX + 8; const y2 = Math.max(...rs.map((q) => q.bottom)) + scrollY + 8; return { x, y, width: x2 - x, height: y2 - y, scale: 1 }; })()`);
    const res = await d.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: r }, 60000);
    fs.writeFileSync(path.join(SHOTS, name), Buffer.from(res.data, 'base64'));
  };
  const viewShot = async (name) => { if (NO_SHOTS) return; const res = await d.send('Page.captureScreenshot', { format: 'png' }, 60000); fs.writeFileSync(path.join(SHOTS, name), Buffer.from(res.data, 'base64')); };
  const canvasHash = () => ev(`(async () => { const c = document.getElementById('preview'); const p = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; const h = await crypto.subtle.digest('SHA-256', p); return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join(''); })()`);
  const typePhrase = async (t) => {
    const n = await ev('window.uweDiagnostics.phraseCount = (window.uweDiagnostics.phraseCount || 0)');
    await ev(`(() => { window.uweDiagnostics.lastPhrase = null; const i = document.getElementById('phrase'); i.value = ${JSON.stringify(t)}; document.getElementById('phrase-form').requestSubmit(); })()`);
    await until('window.uweDiagnostics.lastPhrase !== null', 120000);
    await sleep(400);
    void n;
    return ev('window.uweDiagnostics.lastPhrase');
  };
  // peak of the renderer process (page plus its dedicated workers) during a phase, and its level just before the phase: the difference approximates the
  // memory the phase's model worker added (performance.memory is not available in workers, so per-worker numbers cannot be read directly)
  const memPhase = (name, from) => { const peak = sampler.summarize(from, Date.now()); const base = sampler.summarize(from - 3000, from); const r = (s) => s.max_single_process_priv_MB.renderer || 0; out.memory[name] = { rendererPeakMB: r(peak), rendererBeforeMB: r(base), addedMB: Math.round((r(peak) - r(base)) * 10) / 10, totalPrivatePeakMB: peak.total_priv_MB, gpuProcessPeakMB: peak.by_type_priv_MB['gpu-process'] || 0, samples: peak.samples }; };
  // ---------- start, service worker ----------
  await d.goto(origin + '/');
  await ready();
  await ev('navigator.serviceWorker.ready.then(() => true)');
  await reloadNormal();
  check('service worker controls the page', await until('!!navigator.serviceWorker.controller', 15000));
  const tStart = Date.now();
  // ---------- AC-31 wording with nothing installed ----------
  const wording = await ev(`(() => {
    const panel = document.getElementById('models-panel');
    const outside = [...document.body.querySelectorAll('*')].filter((e) => !panel.contains(e) && e.children.length === 0 && e.offsetParent !== null).map((e) => e.textContent).join(' ') + ' ' + [...document.querySelectorAll('[aria-label],[title]')].filter((e) => !panel.contains(e)).map((e) => (e.getAttribute('aria-label') || '') + ' ' + (e.title || '')).join(' ');
    return { outside, lite: document.getElementById('card-lite').textContent, std: document.getElementById('card-standard').textContent };
  })()`);
  const badOutside = wording.outside.match(/\b(ai|chat|models?|language layer)\b/gi);
  check('AC-31: with nothing installed, no "AI", "chat", "model" or "language layer" outside the Models panel', !badOutside, badOutside);
  check('AC-31: the Lite card does not say AI; the word AI appears in the Standard card', !/\bAI\b/.test(wording.lite) && /\bAI\b/.test(wording.std), { lite: wording.lite.slice(0, 120) });
  check('Standard controls are hidden while nothing is installed', await ev("['matcher-row','depth-row','subject-row'].every((id) => document.getElementById(id).hidden)"));
  // ---------- Models panel and consent ----------
  await until("document.querySelectorAll('#model-rows li').length === 3 && !/Checking/.test(document.getElementById('model-rows').textContent)", 20000);
  const rowsText = await ev("[...document.querySelectorAll('#model-rows li')].map((l) => l.textContent)");
  check('the three Standard rows show exact sizes in MB (matcher 23.7, depth 27.3, regions 141.8), licence and purpose', /23\.7 MB/.test(rowsText[0]) && /27\.3 MB/.test(rowsText[1]) && /141\.8 MB/.test(rowsText[2]) && rowsText.every((t) => /Licence: Apache-2\.0/.test(t) && /Speed:/.test(t) && /Memory:/.test(t)), rowsText.map((t) => t.slice(0, 80)));
  check('the regions row warns that it is slow and large', /slow/.test(rowsText[2]) && /large/.test(rowsText[2]));
  check('the depth row states the measured null result', /did not improve colour/.test(rowsText[1]));
  check('download button is disabled with nothing selected', await ev("document.getElementById('model-download').disabled"));
  await ev("document.getElementById('model-matcher').click(); document.getElementById('model-depth').click()");
  await until("/Download 73\\.5 MB/.test(document.getElementById('model-download').textContent)", 10000);
  check('selecting matcher and depth shows Download 73.5 MB (23.7 + 27.3 + the 22.5 MB runtime once)', /Download 73\.5 MB/.test(await ev("document.getElementById('model-download').textContent")), await ev("document.getElementById('model-total').textContent"));
  await ev("document.getElementById('model-download').click()");
  await until("document.getElementById('consent-dialog').open", 10000);
  const consent = await ev("({ title: document.getElementById('consent-title').textContent, text: document.getElementById('consent-text').textContent, items: [...document.querySelectorAll('#consent-list li')].map((l) => l.textContent), focus: document.activeElement.id })");
  check('consent dialog: "This downloads 73.5 MB from this same site and stores it in this browser. Your photos are never uploaded. On a metered connection this uses data."', consent.text === 'This downloads 73.5 MB from this same site and stores it in this browser. Your photos are never uploaded. On a metered connection this uses data.', consent.text);
  check('consent dialog lists each part with size, purpose and licence, and focus starts on Cancel', consent.items.length === 3 && consent.items.every((t) => /MB/.test(t) && /Licence/.test(t)) && consent.focus === 'consent-no', consent.items.map((t) => t.slice(0, 90)));
  await d.setViewport(1400, 1000);
  await viewShot('m8-1400-0-consent-dialog.png');
  await ev("document.getElementById('consent-no').click()");
  check('AC-18: no request for a model or the runtime before consent (server log), and Cancel downloads nothing', modelHits().length === 0 && !(await ev("document.getElementById('consent-dialog').open")), modelHits());
  // ---------- download with a cancel and a resume (throttled so the cancel lands mid-way) ----------
  await d.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: 6e6, uploadThroughput: 6e6 });
  let logFrom = log.length;
  await ev("document.getElementById('model-download').click()");
  await until("document.getElementById('consent-dialog').open", 10000);
  await ev("document.getElementById('consent-ok').click()");
  await until("/Downloading: .*\\((4[5-9]|[5-9]\\d) %\\)/.test(document.getElementById('model-progress').textContent) || /Done/.test(document.getElementById('model-progress').textContent)", 120000, 100);
  await ev("document.getElementById('model-cancel').click()");
  await until("/cancelled|Done/.test(document.getElementById('model-progress').textContent)", 30000);
  const cancelled = await ev("document.getElementById('model-progress').textContent");
  check('Cancel stops the transfer and keeps the verified chunks', /cancelled/.test(cancelled), cancelled);
  const firstRanges = log.slice(logFrom).filter((e) => e.range).map((e) => `${e.path} ${e.range}`);
  await d.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  // a reload in between: the next page continues from the stored chunks
  await reloadNormal();
  await until("document.querySelectorAll('#model-rows li').length === 3 && !/Checking/.test(document.getElementById('model-rows').textContent)", 20000);
  logFrom = log.length;
  const tDl = Date.now();
  await ev("document.getElementById('model-matcher').click(); document.getElementById('model-depth').click()");
  await until("!document.getElementById('model-download').disabled", 10000);
  await ev("document.getElementById('model-download').click()");
  await until("document.getElementById('consent-dialog').open", 10000);
  await ev("document.getElementById('consent-ok').click()");
  await until("/Done/.test(document.getElementById('model-progress').textContent)", 300000, 200);
  out.timings.install = { ...(await ev('window.uweDiagnostics.lastInstall')), wallMs: Date.now() - tDl };
  const secondRanges = log.slice(logFrom).filter((e) => e.range).map((e) => `${e.path} ${e.range}`);
  const refetched = secondRanges.filter((r) => firstRanges.includes(r));
  check('AC-18: after a reload the download resumes: verified chunks and finished files are not fetched again (at most the chunk in flight at Cancel)', out.timings.install.resumedChunks > 0 && refetched.length <= 1, { resumedChunks: out.timings.install.resumedChunks, firstRanges: firstRanges.length, secondRanges: secondRanges.length, refetchedSame: refetched.length });
  info('AC-18: refetched in the second attempt (at most the chunk that was in flight when Cancel was pressed)', refetched);
  check('matcher and depth show as downloaded; their controls appear', await until("document.getElementById('model-rows').textContent.split('Downloaded.').length === 3 && !document.getElementById('matcher-row').hidden && !document.getElementById('depth-row').hidden", 20000));
  // ---------- matcher on loose wording ----------
  await ev("document.getElementById('sample').click()");
  await waitStatus(/^Opened/);
  await ev("document.getElementById('auto').click()");
  await waitStatus(/^Auto-correct applied/);
  let memFrom = Date.now();
  const tM = Date.now();
  const p0 = await typePhrase('it looks too sickly green');
  out.timings.matcherFirstRequestMs = Date.now() - tM;
  out.timings.matcherReadyMs = await ev('window.uweDiagnostics.matcherReadyMs');
  info('matcher on "it looks too sickly green" (margin below delta: it asks, with Less green first)', p0 && p0.plan);
  await ev("document.getElementById('clarify').textContent = ''");
  const p1 = await typePhrase('everything looks foggy');
  check('FR-31: loose wording "everything looks foggy" goes through the matcher and becomes Less haze', p1 && p1.via === 'matcher' && p1.plan.ops.length === 1 && p1.plan.ops[0].intent === 'dehaze_up', p1);
  await waitStatus(/^Applied/, 20000);
  const tM2 = Date.now();
  const before = JSON.stringify(await ev('window.uweDiagnostics.lastPhrase'));
  const hBefore = await canvasHash();
  const p2 = await typePhrase('make it better');
  out.timings.matcherRequestMs = Date.now() - tM2;
  const clar = await ev("[...document.querySelectorAll('#clarify button')].map((b) => b.textContent)");
  check('AC-19: a vague request ("make it better") asks with 2 or 3 buttons, offers Auto-correct, and changes nothing', p2.via === 'matcher' && p2.plan.ops.length === 0 && clar.length >= 2 && clar.length <= 3 && clar.includes('Auto-correct') && (await canvasHash()) === hBefore, { clar, plan: p2.plan });
  const p3 = await typePhrase('bake me a loaf of bread');
  check('AC-19: an out-of-scope request is refused with a reason and changes nothing', p3.via === 'matcher' && p3.plan.ops.length === 0 && !p3.plan.clarify && p3.plan.unsupported.length === 1 && (await canvasHash()) === hBefore, p3.plan);
  void before;
  memPhase('matcher', memFrom);
  // agreement of the browser matcher with the Node dev run (record 0009) on the 30 dev requests
  const rec = fs.readFileSync(path.join(ROOT, 'eval', 'records', '0009-dev-DEV-parse.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.type === 'row');
  const sig = (p) => (p ? JSON.stringify({ ops: p.ops.map((o) => [o.intent, o.amount, o.target]), clarify: p.clarify ? p.clarify.options.map((o) => o.intent) : null, unsupported: p.unsupported.length }) : 'none');
  let agree = 0;
  const differ = [];
  for (const r of rec) {
    const m = await ev(`window.uweDiagnostics.matchText(${JSON.stringify(r.text)})`, 120000);
    if (sig(m && m.plan) === sig(r.plan)) agree++; else differ.push({ id: r.id, browser: sig(m && m.plan), node: sig(r.plan) });
  }
  out.matcherParity = { agree, n: rec.length, differ };
  check('matcher parity: the browser (WASM) gives the same plan as the Node dev run (record 0009) on the 30 dev requests', agree === rec.length, { agree, n: rec.length, differ });
  // ---------- depth switch (AC-21) ----------
  memFrom = Date.now();
  const hNoDepth = await canvasHash();
  await ev("document.getElementById('use-depth').click()");
  await waitStatus(/^Depth (is used|was checked)/, 180000);
  await sleep(600);
  out.timings.depth = await ev('window.uweDiagnostics.lastDepth');
  const depthText = await ev("document.getElementById('depth-info').textContent");
  check('AC-21: the depth switch runs the depth model and the estimate says whether depth was used', /^Depth was (used|not used)/.test(depthText) && out.timings.depth && out.timings.depth.width > 0, depthText);
  await ev("document.getElementById('report-refresh').click()");
  await until("/Depth/.test(document.getElementById('report-params').textContent)", 60000);
  const repDepth = await ev("[...document.querySelectorAll('#report-params li')].map((l) => l.textContent).find((t) => /Depth/.test(t))");
  check('AC-21: the change report states whether depth was used', /Depth/.test(repDepth || ''), repDepth);
  await ev("document.getElementById('use-depth').click()");
  await waitStatus(/^Depth switched off/, 30000);
  await until("performance.getEntriesByName('uwe-render-latency-full').length > 0", 10000);
  await sleep(800);
  check('AC-21: switching depth off restores the estimate without depth exactly (same preview pixels)', (await canvasHash()) === hNoDepth);
  memPhase('depth', memFrom);
  // ---------- Regions: install and propose masks ----------
  logFrom = log.length;
  await ev("document.getElementById('model-matcher').checked = false; document.getElementById('model-depth').checked = false; document.getElementById('model-regions').click()");
  await until("/Download 141\\.8 MB/.test(document.getElementById('model-download').textContent)", 10000);
  check('the regions add-on alone shows Download 141.8 MB (the runtime is already here)', /141\.8 MB/.test(await ev("document.getElementById('model-download').textContent")));
  await ev("document.getElementById('model-download').click()");
  await until("document.getElementById('consent-dialog').open", 10000);
  await ev("window.uweDiagnostics.lastInstall = null; document.getElementById('consent-ok').click()");
  const tR = Date.now();
  await until("window.uweDiagnostics.lastInstall && window.uweDiagnostics.lastInstall.ids.includes('regions')", 300000, 200);
  out.timings.installRegions = { ...(await ev('window.uweDiagnostics.lastInstall')), wallMs: Date.now() - tR };
  check('regions downloaded; the subject finder appears', await until("!document.getElementById('subject-row').hidden && !document.getElementById('subject-find').disabled", 20000));
  await sleep(3000);
  memFrom = Date.now();
  await ev("document.getElementById('subject-name').value = 'colour chart'; document.getElementById('subject-find').click()");
  await waitStatus(/^Proposed a rough mask/, 180000);
  out.timings.segmentFirst = await ev('window.uweDiagnostics.lastSegment');
  const minfo = await ev("document.getElementById('mask-info').textContent");
  check('FR-32: naming a subject ("colour chart") proposes a text-prompted mask, shown as pending and editable', /text-prompted/.test(minfo) && /Waiting for you to accept it/.test(minfo) && !(await ev("document.getElementById('mask-tools').disabled")), minfo);
  check('the proposed mask for "colour chart" on the synthetic chart is not empty', out.timings.segmentFirst.coverage > 0.05, out.timings.segmentFirst);
  const pc = await typePhrase('a bit brighter on the colour chart');
  await until("document.querySelectorAll('#chips li').length > 0", 60000);
  const chip1 = await ev("document.querySelector('#chips li').textContent");
  check('AC-20: a request on the proposed mask waits as a chip and applies nothing before Accept', pc.plan.ops.length === 1 && /colour chart/.test(chip1) && /Not applied yet/.test(chip1) && (await ev('document.getElementById("region-list").children.length')) === 0, { plan: pc.plan, chip1 });
  await ev("document.getElementById('mask-overlay').checked = true; document.getElementById('mask-overlay').dispatchEvent(new Event('change'))");
  await sleep(300);
  await shotEls('m8-1400-2-region-edit.png', ['stage', 'phrase-panel']);
  await d.setViewport(375, 812);
  await sleep(600);
  await shotEls('m8-375-2-region-edit.png', ['stage', 'phrase-panel']);
  await d.setViewport(1400, 1000);
  await sleep(300);
  await ev("[...document.querySelectorAll('#chips li button')].find((b) => b.textContent === 'Accept mask').click()");
  await waitStatus(/^Applied: /, 30000);
  check('AC-20: Accept mask adds the region edit (one region in the list)', (await ev('document.getElementById("region-list").children.length')) === 1);
  // a region request: the matcher reads a named subject, the Regions download proposes its mask, the edit waits as a chip
  const regionsBefore = await ev('window.uweDiagnostics && JSON.stringify(document.getElementById("region-list").children.length)');
  const p4 = await typePhrase('brighter on the diver');
  const gotChip = await until("document.querySelectorAll('#chips li').length > 0", 180000);
  if (!gotChip) throw new Error('no chip for the region request: ' + JSON.stringify(p4));
  out.timings.segmentSecond = await ev('window.uweDiagnostics.lastSegment');
  const chip = await ev("document.querySelector('#chips li').textContent");
  check('AC-20: "brighter on the diver" becomes a pending chip on a proposed mask; nothing is applied before Accept', p4.plan.ops.length === 1 && p4.plan.ops[0].target && p4.plan.ops[0].target.region === 'diver' && /proposed from the name, rough/.test(chip) && /Not applied yet/.test(chip) && (await ev('document.getElementById("region-list").children.length')) === Number(regionsBefore), { plan: p4.plan, chip });
  await ev("[...document.querySelectorAll('#chips li button')].find((b) => b.textContent === 'Cancel').click()");
  await waitStatus(/^Region edit cancelled/, 10000);
  check('Cancel on the chip discards it and changes nothing', (await ev('document.getElementById("region-list").children.length')) === Number(regionsBefore));
  memPhase('regions', memFrom);
  // 375 px views
  await d.setViewport(375, 812);
  await sleep(500);
  await ev("document.getElementById('models-panel').scrollIntoView()");
  await shotEls('m8-375-1-models.png', ['models-panel']);
  check('375 px: no horizontal scroll with the Models panel and the Standard controls', await ev('document.documentElement.scrollWidth <= window.innerWidth'));
  await d.setViewport(1400, 1000);
  await sleep(300);
  await shotEls('m8-1400-1-models.png', ['models-panel']);
  // ---------- offline after download: a fresh page uses only the cache ----------
  await reloadNormal();
  await until("document.getElementById('model-rows').textContent.split('Downloaded.').length === 4", 20000);
  logFrom = log.length;
  await ev("document.getElementById('sample').click()");
  await waitStatus(/^Opened/);
  const p5 = await typePhrase('the shadows are far too dark');
  await ev("document.getElementById('use-depth').click()");
  await waitStatus(/^Depth (is used|was checked)/, 180000);
  await ev("document.getElementById('subject-name').value = 'sand'; document.getElementById('subject-find').click()");
  await waitStatus(/^Proposed a rough mask/, 180000);
  const offlineHits = modelHits(logFrom);
  check('offline after download: matcher, depth and regions ran on a new page with no request reaching the server for model files or the runtime', offlineHits.length === 0 && p5 && p5.via === 'matcher', { hits: offlineHits, via: p5 && p5.via });
  const names = await ev('caches.keys()');
  check('AC-04: the only Cache Storage names are uwe- names', names.length > 0 && names.every((n) => n.startsWith('uwe-')), names);
  // ---------- EXIF still stripped, with Standard features in use ----------
  const exifPath = path.join(TMP, 'm8-exif-input.jpg');
  fs.writeFileSync(exifPath, exifJpeg());
  await d.setFiles('#file', [exifPath]);
  await waitStatus(/^Opened/);
  await ev("document.getElementById('auto').click()");
  await waitStatus(/^Auto-correct applied/);
  await ev("document.getElementById('use-depth').click()");
  await waitStatus(/^Depth (is used|was checked)/, 180000);
  await ev("document.getElementById('format').value = 'jpeg'; document.getElementById('format').dispatchEvent(new Event('change')); document.getElementById('export').click()");
  await waitStatus(/^Exported/, 120000);
  const fileName = 'm8-exif-input-corrected.jpg';
  for (let i = 0; i < 50 && !fs.existsSync(path.join(DL, fileName)); i++) await sleep(200);
  const exp = fs.readFileSync(path.join(DL, fileName));
  check('EXIF and GPS canaries are stripped from an export made with depth switched on', !hasBytes(exp, 'Exif\0\0') && !hasBytes(exp, 'CANARY'), { bytes: exp.length });
  // ---------- network guarantees ----------
  const diag = await ev('({ blocked: window.uweDiagnostics.blocked, violations: window.uweDiagnostics.violations })');
  const foreign = d.requests.filter((u) => !u.startsWith(origin + '/'));
  check('zero off-origin requests during the whole M8 session (page and workers)', foreign.length === 0, foreign);
  check('service worker and worker lockdown blocked nothing; no CSP violations', diag.blocked.length === 0 && diag.violations.length === 0, diag);
  // ---------- removal ----------
  await ev("document.getElementById('model-remove').click()");
  await until("document.getElementById('remove-dialog').open", 5000);
  await ev("document.getElementById('remove-ok').click()");
  await waitStatus(/^The downloaded models were removed/, 30000);
  const after = await ev('caches.keys()');
  check('AC-18: Remove downloaded models deletes the uwe- caches; every row is back to Not downloaded; the controls hide', after.every((n) => !n.startsWith('uwe-')) && (await ev("document.getElementById('model-rows').textContent.split('Not downloaded.').length === 4 && document.getElementById('depth-row').hidden")), after);
  await ev("document.getElementById('auto').click()");
  check('Lite still works after removal', !!(await waitStatus(/^Auto-correct applied/, 30000)));
  // ---------- AC-35: memory of each model in isolation (as in M0: a fresh profile, the page idle, one model worker, renderer process peak) ----------
  // Ceilings: NFR-02 as amended by the owner to the M8 measurements (requirements.md, docs/DECISIONS.md M8-07 and M8-12).
  const CEILING = { matcher: 600, depth: 720, regions: 1450 };
  const synth = underwater(makeScene(1200, 800), { beta: [0.4, 0.08, 0.04], B: [0.02, 0.24, 0.38], z0: 2.0, gz: 1.4, gx: 0.3 });
  const synthB64 = Buffer.from(synth.data.buffer, synth.data.byteOffset, synth.data.length).toString('base64');
  out.isolated = {};
  for (const kind of ['matcher', 'depth', 'regions']) {
    const di = await openEdge({});
    const si = startSampler(di.dir, 200);
    try {
      await di.goto(origin + '/');
      await di.waitFor(async () => (await di.evaluate("/^Ready/.test(document.getElementById('status').textContent)")) || null, 30000);
      await di.evaluate(`(async () => { const { createManager } = await import('/src/models/manager.mjs'); const manifest = await (await fetch('/src/models/manifest.json')).json(); await createManager({ manifest, modelsUrl: location.origin + '/models/' }).install([${JSON.stringify(kind)}], { consent: true }); return true; })()`, 300000);
      await di.goto(origin + '/'); // a fresh page: the download buffers are gone, the files stay in the cache
      await di.waitFor(async () => (await di.evaluate("/^Ready/.test(document.getElementById('status').textContent)")) || null, 30000);
      await sleep(3000);
      const t0 = Date.now();
      const res = await di.evaluate(`(async () => {
        const w = new Worker('/src/ai/${kind === 'matcher' ? 'worker-embed' : 'worker-vision'}.mjs', { type: 'module' });
        await new Promise((r) => { w.onmessage = (e) => { if (e.data && e.data.id === 0) r(); }; });
        let next = 1; const pending = new Map();
        w.onmessage = (e) => { const p = pending.get(e.data.id); if (p) { pending.delete(e.data.id); e.data.ok ? p.resolve(e.data.result) : p.reject(new Error(e.data.error.message)); } };
        const call = (task, args) => new Promise((resolve, reject) => { const id = next++; pending.set(id, { resolve, reject }); w.postMessage({ id, task, args }); });
        const rgba = () => new Uint8ClampedArray(Uint8Array.from(atob(${JSON.stringify(synthB64)}), (c) => c.charCodeAt(0)).buffer);
        const t = performance.now();
        if (${JSON.stringify(kind)} === 'matcher') { const ex = (await (await fetch('/src/lang/exemplars.json')).json()).exemplars; for (const list of Object.values(ex)) for (const s of list) await call('embed', { texts: [s] }); }
        else if (${JSON.stringify(kind)} === 'depth') { await call('depth', { rgba: rgba(), width: 1200, height: 800 }); await call('depth', { rgba: rgba(), width: 1200, height: 800 }); }
        else { await call('segment', { rgba: rgba(), width: 1200, height: 800, prompts: ['water', 'a fish', 'a diver', 'coral', 'sand', 'colour chart'] }); }
        return { ms: performance.now() - t };
      })()`, 600000);
      await sleep(1000);
      const peak = si.summarize(t0, Date.now()), base = si.summarize(t0 - 2500, t0);
      const r = (s) => s.max_single_process_priv_MB.renderer || 0;
      out.isolated[kind] = { rendererPeakMB: r(peak), rendererIdleMB: r(base), ceilingMB: CEILING[kind], workMs: Math.round(res.ms), gpuProcessPeakMB: peak.by_type_priv_MB['gpu-process'] || 0 };
      check(`AC-35: ${kind} alone, renderer process peak ${r(peak)} MB, NFR-02 ceiling ${CEILING[kind]} MB (owner amendment to the M8 measurements)`, r(peak) <= CEILING[kind], out.isolated[kind]);
    } finally { si.stop(); await di.close(); }
  }
  out.totalSeconds = Math.round((Date.now() - tStart) / 1000);
  out.serverRequests = log.length;
  sampler.stop();
  fs.writeFileSync(path.join(VERIFY, 'm8-smoke-edge.json'), JSON.stringify(out, null, 1));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} M8 browser checks passed`);
  await d.close();
  await srv.close();
  fs.rmSync(exifPath, { force: true });
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => { console.error(e.stack || e); process.exit(2); });
void encodePng;
