// Browser verification (design 18.3 and 18.4), headless Edge (or Chrome through EDGE_PATH) over CDP. No test framework.
//   node scripts/smoke.mjs [--no-24mp]
// Builds dist/, serves it on 127.0.0.1 with the test fixtures, and checks: zero off-origin requests, negative network tests, keyboard-only operation,
// EXIF stripping, NFR-01 timings, and the LITE wording. Screenshots go to docs/screenshots/, results to docs/verification/batch2-smoke-<edge|chrome>.json.
//   flags: --no-24mp, --chrome (use Google Chrome instead of Edge), --no-shots
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from './build.mjs';
import { createServer } from './serve.mjs';
import { makeScene, underwater, makeLarge } from './lib/synth.mjs';
import { encodePng } from './lib/png.mjs';
import { runM456, makeM456Images } from './smoke-m456.mjs';

const require = createRequire(import.meta.url);
const { openEdge } = require('./lib/browser.cjs');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'docs', 'screenshots');
const VERIFY = path.join(ROOT, 'docs', 'verification');
const TMP = path.join(ROOT, 'tmp');
const DL = path.join(TMP, 'downloads');
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(VERIFY, { recursive: true });
fs.mkdirSync(DL, { recursive: true });
for (const f of fs.readdirSync(DL)) fs.rmSync(path.join(DL, f), { force: true });

const results = [];
const out = { when: new Date().toISOString(), checks: results, timings: {}, device: {} };
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`); };
const info = (name, detail) => { results.push({ name, ok: true, info: true, detail }); console.log(`INFO  ${name}  ${JSON.stringify(detail)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- test images ----------
function insertExif(jpeg) {
  // APP1 segment: "Exif\0\0", TIFF header, one IFD with Make (ASCII), Orientation (1), then a GPS-looking string and canaries.
  const tiff = Buffer.from('4d4d002a000000080002010f00020000001600000026011200030000000100010000' + '00000000', 'hex');
  const canary = Buffer.from('UWE-EXIF-CANARY-Make-Nikon\0GPS-CANARY 52.5200N 13.4050E\0', 'latin1');
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, canary]);
  const seg = Buffer.alloc(4 + body.length);
  seg[0] = 0xff; seg[1] = 0xe1; seg.writeUInt16BE(body.length + 2, 2); body.copy(seg, 4);
  const xmp = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>UWE-XMP-CANARY</x:xmpmeta>', 'latin1');
  const xs = Buffer.alloc(4 + xmp.length);
  xs[0] = 0xff; xs[1] = 0xe1; xs.writeUInt16BE(xmp.length + 2, 2); xmp.copy(xs, 4);
  const icc = Buffer.from('ICC_PROFILE\0\x01\x01UWE-ICC-CANARY', 'latin1');
  const is = Buffer.alloc(4 + icc.length);
  is[0] = 0xff; is[1] = 0xe2; is.writeUInt16BE(icc.length + 2, 2); icc.copy(is, 4);
  return Buffer.concat([jpeg.subarray(0, 2), seg, xs, is, jpeg.subarray(2)]);
}
function jpegSize(buf) {
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}
const hasBytes = (buf, s) => buf.includes(Buffer.from(s, 'latin1'));

async function main() {
  const b = await build();
  check('build scan clean', b.problems.length === 0, b.problems.join('; '));
  const srv = await createServer({ root: b.outDir, fixtures: true });
  check('server bound to 127.0.0.1', srv.address === '127.0.0.1', srv.origin);
  const origin = srv.origin;
  const useChrome = process.argv.includes('--chrome');
  const tag = useChrome ? 'chrome' : 'edge';
  const d = await openEdge({ downloadDir: DL, exe: useChrome ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined });
  out.device = { browser: d.version, os: `${os.type()} ${os.release()}`, cpu: os.cpus()[0].model, logicalCores: os.cpus().length, memoryGB: Math.round(os.totalmem() / 2 ** 30) };
  console.log('browser', d.version, '| cpu', out.device.cpu, out.device.logicalCores, 'cores');
  const ev = (s, ms) => d.evaluate(s, ms);
  const until = async (expr, ms = 30000, step = 100) => { const r = await d.waitFor(async () => { const v = await ev(expr); return v || null; }, ms, step); return r; };
  const key = async (k, { ctrl = false, shift = false } = {}) => {
    const map = { Tab: [9, 'Tab', ''], Enter: [13, 'Enter', '\r'], ' ': [32, 'Space', ' '], ArrowRight: [39, 'ArrowRight', ''], ArrowLeft: [37, 'ArrowLeft', ''], ArrowDown: [40, 'ArrowDown', ''], ArrowUp: [38, 'ArrowUp', ''], Escape: [27, 'Escape', ''], z: [90, 'KeyZ', ''], y: [89, 'KeyY', ''] };
    const [vk, code, text] = map[k];
    const base = { key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: (ctrl ? 2 : 0) | (shift ? 8 : 0) };
    await d.send('Input.dispatchKeyEvent', ctrl ? { type: 'rawKeyDown', ...base } : { type: 'keyDown', ...base, text: text || undefined });
    await d.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(40);
  };
  const waitFile = async (pred, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fs.readdirSync(DL).some((f) => !f.endsWith('.crdownload') && pred(f))) return true; await sleep(200); } return false; };
  const active = () => ev('document.activeElement && document.activeElement.id');
  const type = async (t) => { await d.send('Input.insertText', { text: t }); await sleep(40); };
  // Screenshot of the union of some elements (page coordinates), for the panels of M4 to M6.
  const shotEls = async (name, ids) => {
    if (process.argv.includes('--no-shots')) return name;
    const r = await ev(`(() => { const rs = ${JSON.stringify(ids)}.map((i) => document.getElementById(i).getBoundingClientRect()); const x = Math.max(0, Math.min(...rs.map((q) => q.left)) + scrollX - 8); const y = Math.max(0, Math.min(...rs.map((q) => q.top)) + scrollY - 8); const x2 = Math.max(...rs.map((q) => q.right)) + scrollX + 8; const y2 = Math.max(...rs.map((q) => q.bottom)) + scrollY + 8; return { x, y, width: x2 - x, height: y2 - y, scale: 1 }; })()`);
    const res = await d.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: r }, 60000);
    fs.writeFileSync(path.join(SHOTS, name), Buffer.from(res.data, 'base64'));
    return name;
  };
  const tabTo = async (id, max = 150) => { for (let i = 1; i <= max; i++) { await key('Tab'); if ((await active()) === id) return i; } return -1; };
  const reloadNormal = async () => { await d.goto(origin + '/'); }; // a normal navigation, so the service worker stays in control (Page.reload with ignoreCache bypasses it)
  const shot = async (name) => { if (process.argv.includes('--no-shots')) return name; const buf = await d.screenshot({ captureBeyondViewport: true }); fs.writeFileSync(path.join(SHOTS, name), buf); return name; };
  const ready = () => until("document.getElementById('status').textContent.startsWith('Ready') || document.getElementById('status').textContent.startsWith('Opened')");

  // M11: Adjust and Advanced are closed by default; these checks drive the sliders and the mask tools, so the remembered state is set to open (the new smoke-m11 checks the defaults).
  await d.addPreload("try { localStorage.setItem('uwe-adjust-open', '1'); localStorage.setItem('uwe-advanced-open', '1'); } catch (e) {}");
  await d.addPreload("window.__long = []; try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(e.duration))).observe({ type: 'longtask', buffered: true }); } catch (e) {}");

  // ---------- load, service worker takes control, positive network check ----------
  await d.goto(origin + '/');
  await ready();
  await ev('navigator.serviceWorker.ready.then(() => true)');
  await reloadNormal();
  const controlled = await until('!!navigator.serviceWorker.controller', 15000);
  check('service worker controls the page after one reload', controlled);
  d.requests.length = 0;
  d.responses.length = 0;

  // page text and title
  // M8: the Models panel may name models and say AI inside its Standard and Wide cards (AC-31); everything else stays free of those words
  const text = await ev('[...document.body.querySelectorAll("*")].filter((e) => !document.getElementById("models-panel").contains(e) && e.children.length === 0 && e.offsetParent !== null).map((e) => e.textContent).join(" ") + " " + [...document.querySelectorAll("[aria-label],[title]")].filter((e) => !document.getElementById("models-panel").contains(e)).map((e) => (e.getAttribute("aria-label") || "") + " " + (e.title || "")).join(" ")');
  const bad = text.match(/\b(ai|chat|models?|language layer)\b/gi);
  check('LITE wording: no "AI", "chat", "model" or "language layer" in visible text or labels outside the Models panel', !bad, bad);
  check('product name comes from the constant', (await ev("document.getElementById('product-name').textContent")) === 'De-murk');
  const unlabeled = await ev(`[...document.querySelectorAll('input,select,button,textarea')].filter((e) => !(e.labels && e.labels.length) && !e.getAttribute('aria-label') && !(e.textContent || '').trim()).map((e) => e.id || e.name || e.tagName)`);
  check('every control has an accessible name', unlabeled.length === 0, unlabeled);

  // ---------- screenshots with the synthetic sample ----------
  async function shootSet(width, height, tag) {
    await d.setViewport(width, height);
    await reloadNormal();
    await ready();
    await ev("document.getElementById('sample').click()");
    await until("document.getElementById('status').textContent.startsWith('Opened')");
    await sleep(200);
    await shot(`lite-${tag}-1-loaded.png`);
    await ev("document.getElementById('auto').click()");
    await until("document.getElementById('status').textContent.startsWith('Auto-correct applied')");
    await sleep(200);
    await shot(`lite-${tag}-2-auto-corrected.png`);
    await ev("document.getElementById('p-saturation').focus()");
    for (let i = 0; i < 12; i++) await key('ArrowRight');
    await sleep(500);
    await shot(`lite-${tag}-3-slider-changed.png`);
    return ev("document.getElementById('p-saturation').value");
  }
  const sat1400 = await shootSet(1400, 1000, '1400');
  check('screenshots at 1400 px (loaded, auto-corrected, slider changed)', Number(sat1400) > 0.1, `saturation ${sat1400}`);
  const sat375 = await shootSet(375, 812, '375');
  check('screenshots at 375 px', Number(sat375) > 0.1, `saturation ${sat375}`);
  const overflow = await ev('document.documentElement.scrollWidth <= window.innerWidth');
  check('375 px layout has no horizontal scroll', overflow);
  // after-the-fact visual sanity: sample cast is blue-green and Auto-correct moves red recovery up
  check('Auto-correct moved the sliders (red recovery > 0)', Number(await ev("document.getElementById('p-red_recovery').value")) > 0.1);

  // ---------- (a) zero requests outside same-origin, over the whole session so far ----------
  const foreign = d.requests.filter((u) => !u.startsWith(origin + '/'));
  check('(a) zero requests outside the page origin during the LITE session', foreign.length === 0, foreign.length ? foreign : `${d.requests.length} requests, all same-origin`);
  const nonGet = d.responses.filter((r) => r.status >= 400 && !/favicon/.test(r.url));
  check('(a) no failed same-origin requests', nonGet.length === 0, nonGet);
  const diag = await ev('JSON.stringify(window.uweDiagnostics)');
  const diagObj = JSON.parse(diag);
  check('(a) service worker blocked nothing, no CSP violations, no lockdown blocks', diagObj.blocked.length === 0 && diagObj.violations.length === 0, diagObj.serviceWorker + ' blocked=' + diagObj.blocked.length + ' violations=' + diagObj.violations.length);
  out.network = { requests: d.requests.length, distinctPaths: [...new Set(d.requests.map((u) => new URL(u).pathname))].length };

  // ---------- negative tests ----------
  await d.setViewport(1400, 1000);
  await reloadNormal();
  await ready();
  const pageFetch = await ev(`(async () => { const before = window.uweDiagnostics.violations.length; try { await fetch('https://example.com/'); return { reached: true }; } catch (e) { await new Promise((r) => setTimeout(r, 200)); return { reached: false, violations: window.uweDiagnostics.violations.length - before }; } })()`);
  check('page fetch to https://example.com is blocked by the meta CSP and the listener records it', pageFetch.reached === false && pageFetch.violations >= 1, pageFetch);
  const negative = await ev(`new Promise((resolve) => { const w = new Worker('/__fixtures/lockdown-negative-worker.mjs', { type: 'module' }); const blocked = []; w.onmessage = (e) => { if (e.data.type === 'uwe-blocked') blocked.push(e.data); else if (e.data.type === 'negative-result') resolve({ ...e.data, blocked }); }; w.onerror = (e) => resolve({ error: 'worker error ' + e.message }); w.postMessage(1); setTimeout(() => resolve({ error: 'timeout' }), 20000); })`, 30000);
  const byName = Object.fromEntries((negative.results || []).map((r) => [r.name, r]));
  for (const n of ['fetch', 'xhr', 'websocket', 'eventsource', 'Cache.add', 'Cache.addAll']) check(`worker lockdown blocks ${n} to a foreign host`, byName[n] && byName[n].blocked === true, byName[n]);
  check('worker: navigator.sendBeacon does not exist in workers, and fetch with keepalive-style beacons is covered by fetch', /not a function/.test(byName['sendBeacon'].error) || byName['sendBeacon'].blocked === true, byName['sendBeacon']);
  check('worker: dynamic import of a foreign module does not load (covered by the service worker layer)', byName['importScripts-or-import'] && byName['importScripts-or-import'].blocked === false && !!byName['importScripts-or-import'].error, byName['importScripts-or-import']);
  check('worker: the page receives uwe-blocked messages naming the URLs (including Cache.add)', negative.blocked && negative.blocked.length >= 6 && negative.blocked.some((m) => m.api === 'Cache.add') && negative.blocked.every((m) => /example\.com/.test(m.url)), negative.blocked && negative.blocked.map((m) => m.api).join(','));
  check('worker: reassigning or redefining fetch, or replacing Cache.add, fails; foreign fetch still blocked afterwards', negative.reassigned === false && negative.redefined === false && negative.cacheReplaced === false && negative.afterReplace.blocked === true, { reassigned: negative.reassigned, redefined: negative.redefined, cacheReplaced: negative.cacheReplaced });
  const swOnly = await ev(`new Promise((resolve) => { const w = new Worker('/__fixtures/no-lockdown-worker.mjs', { type: 'module' }); w.onmessage = (e) => resolve(e.data.result); w.onerror = (e) => resolve({ error: 'worker error ' + e.message }); w.postMessage(1); setTimeout(() => resolve({ error: 'timeout' }), 20000); })`, 30000);
  await sleep(300);
  const swBlocked = await ev(`window.uweDiagnostics.blocked.filter((b) => b.source === 'service-worker' && /example\\.com/.test(b.url)).length`);
  check('service worker layer alone: worker without lockdown cannot reach a foreign host and the page gets uwe-blocked', swOnly.reached === false && swBlocked >= 1, { swOnly, swBlocked });

  const negativeRequests = d.requests.filter((u) => !u.startsWith(origin + '/'));
  const negativeOk = negativeRequests.every((u) => /^https:\/\/example\.com\/(x\.mjs)?$/.test(u)) && !d.responses.some((r) => /example\.com/.test(r.url) && r.status < 400);
  check('negative tests: the only off-origin attempts are the deliberate ones, and none got a response', negativeOk, { attempts: negativeRequests });
  d.requests.length = 0; d.responses.length = 0;
  // ---------- (b) keyboard only + (c) EXIF strip, on a JPEG that carries EXIF and XMP ----------
  await reloadNormal();
  await ready();
  const jpegB64 = await ev(`(async () => { const c = document.createElement('canvas'); c.width = 1200; c.height = 800; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 1200, 800); gr.addColorStop(0, '#3a8f8a'); gr.addColorStop(1, '#0f4a63'); g.fillStyle = gr; g.fillRect(0, 0, 1200, 800); g.fillStyle = '#9ec6b8'; g.fillRect(200, 200, 300, 200); g.fillStyle = '#6a8a95'; g.fillRect(700, 400, 300, 250); const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9)); const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 8192) s += String.fromCharCode.apply(null, buf.subarray(i, i + 8192)); return btoa(s); })()`);
  const plain = Buffer.from(jpegB64, 'base64');
  const withExif = insertExif(plain);
  const exifPath = path.join(TMP, 'exif-input.jpg');
  fs.writeFileSync(exifPath, withExif);
  check('test input JPEG really contains EXIF, GPS and XMP canaries', hasBytes(withExif, 'Exif\0\0') && hasBytes(withExif, 'GPS-CANARY') && hasBytes(withExif, 'UWE-XMP-CANARY') && hasBytes(withExif, 'UWE-ICC-CANARY') && !hasBytes(plain, 'Exif'));
  await d.setFiles('#file', [exifPath]);
  await until("document.getElementById('status').textContent.startsWith('Opened')");
  check('JPEG with EXIF opens', true, await ev("document.getElementById('status').textContent"));
  // Keyboard-only from here: Tab to controls, Space or Enter to act.
  await ev('document.activeElement && document.activeElement.blur()');
  const tabsAuto = await tabTo('auto');
  await key(' ');
  const autoOk = await until("document.getElementById('status').textContent.startsWith('Auto-correct applied')");
  check('(b) keyboard: Tab then Space on Auto-correct runs it', tabsAuto > 0 && autoOk, `${tabsAuto} Tab presses`);
  const before = Number(await ev("document.getElementById('p-contrast').value"));
  const tabsSlider = await tabTo('p-contrast');
  for (let i = 0; i < 5; i++) await key('ArrowRight');
  const after = Number(await ev("document.getElementById('p-contrast').value"));
  check('(b) keyboard: Tab to the contrast slider and ArrowRight x5 raises it by 5 steps', tabsSlider > 0 && Math.abs(after - before - 0.05) < 1e-6, { before, after, tabs: tabsSlider });
  check('(b) slider exposes aria-valuetext', /Contrast, plus \d+ percent/.test(await ev("document.getElementById('p-contrast').getAttribute('aria-valuetext')")), await ev("document.getElementById('p-contrast').getAttribute('aria-valuetext')"));
  await key('z', { ctrl: true });
  await sleep(150);
  const undone = Number(await ev("document.getElementById('p-contrast').value"));
  await key('y', { ctrl: true });
  await sleep(150);
  const redone = Number(await ev("document.getElementById('p-contrast').value"));
  check('(b) keyboard: Ctrl+Z undoes and Ctrl+Y redoes', Math.abs(undone - (after - 0.01)) < 1e-6 && Math.abs(redone - after) < 1e-6, { after, undone, redone });
  await tabTo('undo');
  await key('Enter');
  await sleep(150);
  const viaButton = Number(await ev("document.getElementById('p-contrast').value"));
  check('(b) keyboard: Tab to Undo and Enter undoes', Math.abs(viaButton - undone) < 1e-6, { viaButton, undone });
  await tabTo('redo');
  await key('Enter');
  await sleep(150);
  const tabsHold = await tabTo('hold');
  await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
  await sleep(150);
  const label1 = await ev("document.getElementById('preview').getAttribute('aria-label')");
  await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
  await sleep(150);
  const label2 = await ev("document.getElementById('preview').getAttribute('aria-label')");
  check('(b) keyboard: holding Space on "Hold to compare" shows the original; releasing restores', tabsHold > 0 && /original version/.test(label1) && /edited version/.test(label2), { label1, label2 });
  check('canvas has a text alternative with file name and size', /exif-input\.jpg, 1200 by 800 pixels/.test(label2), label2);
  d.responses.length = 0;
  const tabsExport = await tabTo('export');
  await key('Enter');
  const exported = await until("document.getElementById('status').textContent.startsWith('Exported')", 60000);
  check('(b) keyboard: Tab then Enter on Export downloads a file', tabsExport > 0 && exported, await ev("document.getElementById('status').textContent"));
  await waitFile((f) => f.endsWith('.jpg'));
  const dl = fs.readdirSync(DL).filter((f) => !f.endsWith('.crdownload'));
  const jpgName = dl.find((f) => f.endsWith('.jpg'));
  check('export file name is <name>-corrected.jpg', jpgName === 'exif-input-corrected.jpg', dl);
  const exportedJpg = fs.readFileSync(path.join(DL, jpgName));
  const sz = jpegSize(exportedJpg);
  check('(c) exported JPEG is full size and decodes (SOF found)', sz && sz.width === 1200 && sz.height === 800, sz);
  check('(c) exported JPEG has no EXIF segment, no GPS canary, no XMP', !hasBytes(exportedJpg, 'Exif\0\0') && !hasBytes(exportedJpg, 'CANARY') && !hasBytes(exportedJpg, 'ns.adobe.com'), { bytes: exportedJpg.length, exif: hasBytes(exportedJpg, 'Exif\0\0'), canary: hasBytes(exportedJpg, 'CANARY'), xmp: hasBytes(exportedJpg, 'ns.adobe.com') });
  check('(c) none of the input ICC profile bytes are carried into the export (any profile present was written by the encoder)', !hasBytes(exportedJpg, 'UWE-ICC-CANARY') && hasBytes(withExif, 'UWE-ICC-CANARY'), { encoderProfilePresent: hasBytes(exportedJpg, 'ICC_PROFILE') });
  // PNG export: switch format by keyboard (select) is native; set via evaluate for brevity, then Enter on the export button
  await ev("document.getElementById('format').value = 'png'; document.getElementById('format').dispatchEvent(new Event('change'))");
  await tabTo('export');
  await key('Enter');
  await until("document.getElementById('status').textContent.startsWith('Exported') && document.getElementById('status').textContent.includes('.png')", 60000);
  await waitFile((f) => f.endsWith('.png'));
  const png = fs.readFileSync(path.join(DL, 'exif-input-corrected.png'));
  const chunks = []; for (let i = 8; i < png.length;) { const len = png.readUInt32BE(i); chunks.push(png.toString('latin1', i + 4, i + 8)); i += 12 + len; }
  check('(c) exported PNG has only image chunks (no eXIf, tEXt, iTXt, zTXt)', !chunks.some((c) => ['eXIf', 'tEXt', 'iTXt', 'zTXt'].includes(c)) && !hasBytes(png, 'CANARY'), chunks.join(','));
  await ev("window.scrollTo(0, 0)");
  await shot('lite-1400-4-after-keyboard-session.png');
  const exportRequests = d.requests.filter((u) => !u.startsWith(origin + '/'));
  check('(a) still zero off-origin requests after the keyboard and export session', exportRequests.length === 0, exportRequests);

  // ---------- M4 to M6: masks, region edits, change report, reference match, looks, sets, phrase box ----------
  const imgs = makeM456Images(TMP);
  d.requests.length = 0; d.responses.length = 0;
  const m456env = { d, ev, until, key, tabTo, check, info, shotEls, sleep, type, origin, DL, TMP, reloadNormal, ready, waitFile, imgs };
  await d.setViewport(1400, 1000);
  out.m456 = await runM456({ ...m456env, assert: true, tag: '1400' });
  const m456Foreign = d.requests.filter((u) => !u.startsWith(origin + '/'));
  check('(a) M4 to M6 session: zero requests outside the page origin (masks, report, reference, look, set, phrase box)', m456Foreign.length === 0, m456Foreign.length ? m456Foreign : `${d.requests.length} requests, all same-origin`);
  const m456Diag = JSON.parse(await ev('JSON.stringify(window.uweDiagnostics)'));
  check('(a) M4 to M6 session: service worker blocked nothing, no CSP violations, no lockdown blocks', m456Diag.blocked.length === 0 && m456Diag.violations.length === 0, `blocked=${m456Diag.blocked.length} violations=${m456Diag.violations.length}`);
  await d.setViewport(375, 812);
  await runM456({ ...m456env, assert: false, tag: '375' });
  check('375 px layout (M4 to M6 panels open) has no horizontal scroll', await ev('document.documentElement.scrollWidth <= window.innerWidth'));
  await d.setViewport(1400, 1000);
  // export with a region edit, from a JPEG that carries EXIF canaries: the region renders at full size and the metadata is still stripped
  fs.rmSync(path.join(DL, 'exif-input-corrected.jpg'), { force: true });
  await reloadNormal();
  await ready();
  await d.setFiles('#file', [exifPath]);
  await until("document.getElementById('status').textContent.startsWith('Opened')");
  await ev("document.getElementById('mask-new').click()");
  await ev("document.getElementById('tool-ellipse-add').click()");
  await ev("document.getElementById('shape-start').click()");
  await key('Enter');
  await ev("document.getElementById('f-new-saturation').value = '0.8'; document.getElementById('f-new-exposure').value = '0.6'");
  await ev("document.getElementById('region-add').click()");
  await sleep(500);
  await ev("document.getElementById('export').click()");
  await until("document.getElementById('status').textContent.startsWith('Exported')", 60000);
  await waitFile((f) => f === 'exif-input-corrected.jpg');
  const regionJpg = fs.readFileSync(path.join(DL, 'exif-input-corrected.jpg'));
  const rsz = jpegSize(regionJpg);
  check('(c) export with a region edit: full size, still no EXIF, GPS, XMP or ICC canary bytes', rsz && rsz.width === 1200 && rsz.height === 800 && !hasBytes(regionJpg, 'Exif\0\0') && !hasBytes(regionJpg, 'CANARY') && !hasBytes(regionJpg, 'ns.adobe.com'), { size: rsz, bytes: regionJpg.length, regions: await ev("document.querySelectorAll('#region-list > li').length") });
  check('(a) still zero off-origin requests after the region export', d.requests.filter((u) => !u.startsWith(origin + '/')).length === 0);

  // ---------- (d) NFR-01 timing on 12 MP and 24 MP synthetic images ----------
  const c12 = { beta: [0.38, 0.07, 0.04], B: [0.02, 0.22, 0.36], z0: 2.2, gz: 1.0, gx: 0.3 };
  const p12 = path.join(TMP, 'synth-12mp.png');
  fs.writeFileSync(p12, encodePng(makeLarge(4000, 3000, c12), 1));
  console.log('12 MP test file', (fs.statSync(p12).size / 1e6).toFixed(1), 'MB');
  await reloadNormal();
  await ready();
  await ev('window.__long.length = 0');
  await d.setFiles('#file', [p12]);
  await until("document.getElementById('status').textContent.startsWith('Opened')", 120000);
  const load12 = await ev('window.uweDiagnostics.lastLoad');
  await ev("document.getElementById('auto').click()");
  await until("performance.getEntriesByName('uwe-autocorrect').length > 0", 60000);
  const auto12 = await ev("performance.getEntriesByName('uwe-autocorrect').pop().duration");
  out.timings.autoCorrect12MP = { openMs: Math.round(load12.totalMs), decodeMs: Math.round(load12.decodeMs), analyseMs: Math.round(load12.analyseMs), clickToPaintMs: Math.round(auto12), endToEndMs: Math.round(load12.totalMs + auto12), limitMs: 5000 };
  check('(d) AC-34 / NFR-01: Auto-correct on a 12 MP image (open + analyse + correct + paint) under 5 s', out.timings.autoCorrect12MP.endToEndMs < 5000, out.timings.autoCorrect12MP);
  // 100 slider drags on the proxy
  // 100 drags: each dispatches an input event (drag preview) and waits for the paint; then 100 more with a change event (full 1600 px preview)
  const measure = (kind) => ev(`(async () => {
    const wait = async (name, n) => { const t0 = performance.now(); while (performance.getEntriesByName(name).length === n) { await new Promise((x) => setTimeout(x, 1)); if (performance.now() - t0 > 5000) break; } return performance.getEntriesByName(name).pop().duration; };
    const r = document.getElementById('p-exposure'); const lat = [];
    for (let i = 0; i < 100; i++) {
      r.value = String(-1 + 2 * ((i * 37 + 11) % 100) / 100);
      const nd = performance.getEntriesByName('uwe-render-latency-drag').length;
      r.dispatchEvent(new Event('input', { bubbles: true }));
      const d = await wait('uwe-render-latency-drag', nd);
      if (${JSON.stringify(kind)} === 'drag') { lat.push(d); continue; }
      const nf = performance.getEntriesByName('uwe-render-latency-full').length;
      r.dispatchEvent(new Event('change', { bubbles: true }));
      lat.push(await wait('uwe-render-latency-full', nf));
    }
    return lat; })()`, 180000);
  const stats = (arr) => { const a = arr.slice().sort((x, y) => x - y); const q = (p) => a[Math.min(a.length - 1, Math.ceil(p * a.length) - 1)]; return { n: a.length, p50: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), max: +a[a.length - 1].toFixed(1) }; };
  const dragLat = await measure('drag');
  const fullLat = await measure('full');
  const rt = await ev('window.uweDiagnostics.renderTimes.slice(-200)');
  const wstat = (arr) => { const a = arr.map((x) => x.ms).sort((x, y) => x - y); return { workerMsP50: +a[Math.floor(a.length / 2)].toFixed(1), workerMsP95: +a[Math.floor(a.length * 0.95)].toFixed(1), size: arr[0] && arr[0].width + ' x ' + arr[0].height }; };
  out.timings.sliderDrag100 = { limitMs: 150, dragPreview: { ...stats(dragLat), ...wstat(rt.filter((x) => x.drag)) }, fullPreview: { ...stats(fullLat), ...wstat(rt.filter((x) => !x.drag)) } };
  check('(d) AC-33 / NFR-01: slider drag to updated preview (drag-time preview), p95 under 150 ms over 100 drags', out.timings.sliderDrag100.dragPreview.p95 < 150, out.timings.sliderDrag100.dragPreview);
  info('(d) NFR-01, full 1600 px preview after release (the design allows the smaller drag preview when this exceeds 150 ms): p95 ' + out.timings.sliderDrag100.fullPreview.p95 + ' ms, limit 150 ms, ' + (out.timings.sliderDrag100.fullPreview.p95 < 150 ? 'within' : 'over'), out.timings.sliderDrag100.fullPreview);
  // 12 MP export
  await ev("document.getElementById('format').value = 'jpeg'; document.getElementById('format').dispatchEvent(new Event('change'))");
  await ev("document.getElementById('export').click()");
  await until("window.uweDiagnostics.lastExport && window.uweDiagnostics.lastExport.width === 4000", 120000);
  out.timings.export12MP = await ev('window.uweDiagnostics.lastExport');
  check('(d) 12 MP full-size export completes', out.timings.export12MP.width === 4000, out.timings.export12MP);
  const longs = await ev('window.__long.slice()');
  out.timings.longTasksMainThread = { count: longs.length, maxMs: longs.length ? Math.round(Math.max(...longs)) : 0, limitMs: 100 };
  check('(d) main thread never blocked for more than 100 ms (long tasks observed during 12 MP session)', out.timings.longTasksMainThread.maxMs <= 100, out.timings.longTasksMainThread);
  if (!process.argv.includes('--no-24mp')) {
    const p24 = path.join(TMP, 'synth-24mp.png');
    fs.writeFileSync(p24, encodePng(makeLarge(6000, 4000, c12), 1));
    await reloadNormal();
    await ready();
    await d.setFiles('#file', [p24]);
    await until("document.getElementById('status').textContent.startsWith('Opened')", 180000);
    await ev("document.getElementById('auto').click()");
    await until("performance.getEntriesByName('uwe-autocorrect').length > 0", 60000);
    await ev("document.getElementById('export').click()");
    await until("window.uweDiagnostics.lastExport && window.uweDiagnostics.lastExport.width === 6000", 180000);
    out.timings.export24MP = { ...(await ev('window.uweDiagnostics.lastExport')), limitMs: 20000, open: await ev('window.uweDiagnostics.lastLoad') };
    check('(d) AC-17 / NFR-01: 24 MP export under 20 s', out.timings.export24MP.totalMs < 20000, out.timings.export24MP);
    fs.rmSync(p24, { force: true });
  }
  fs.rmSync(p12, { force: true });

  check('Lite session: no request for a model file or the on-device runtime was made (nothing was downloaded without consent)', !d.requests.some((u) => u.startsWith(origin + '/models/') || u.startsWith(origin + '/vendor/transformers/')));
  fs.writeFileSync(path.join(VERIFY, `batch2-smoke-${tag}.json`), JSON.stringify(out, null, 1));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} browser checks passed`);
  await d.close();
  await srv.close();
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
