// LITE page (M3). Image processing with fixed filters; no downloads; the only network traffic is same-origin static files.
// Main thread: controls, history, drawing. All pixel work runs in workers/pipeline-worker.mjs.
import { PRODUCT_NAME, TAGLINE, TEXT, valueText } from './strings.mjs';
import { PARAMS, identityState, setParam, getParam, isIdentity } from '../core/schema.mjs';
import { History } from './state.mjs';
import { describeEstimate } from '../pipeline/analyse.mjs';
import { initMasks } from './view-masks.mjs';
import { initReport } from './view-report.mjs';
import { initSet } from './view-set.mjs';
import { initPhrase } from './view-phrase.mjs';
import { initModels } from './view-models.mjs';
import { initStandard } from './view-standard.mjs';
import { initWide } from './view-wide.mjs';
import { initGenerative } from './view-generative.mjs';
import { initLanding } from './view-landing.mjs';

const $ = (id) => document.getElementById(id);
const GROUPS = { cast: 'Colour cast', light: 'Light', colour: 'Colour' };

// Diagnostics for the network guarantee (AC-02): everything the page, the service worker or the worker lockdown blocked is recorded here.
export const diagnostics = { blocked: [], violations: [], serviceWorker: 'unsupported' };
const renderTimes = []; // worker-side render time of every preview, for the timing report
diagnostics.renderTimes = renderTimes;
window.uweDiagnostics = diagnostics;
document.addEventListener('securitypolicyviolation', (e) => diagnostics.violations.push({ directive: e.violatedDirective, blocked: e.blockedURI }));

document.title = `${PRODUCT_NAME}: ${TAGLINE}`;
$('product-name').textContent = PRODUCT_NAME;
$('tagline').textContent = TAGLINE;
$('level-note').textContent = TEXT.level;
$('privacy-note').textContent = TEXT.privacy;
$('export-note').textContent = TEXT.exportNote;
for (const l of TEXT.limits) { const li = document.createElement('li'); li.textContent = l; $('limits').append(li); }

// ---------- worker client ----------
let worker = null;
let nextId = 1;
const pending = new Map();

function startWorker() {
  worker = new Worker(new URL('../workers/pipeline-worker.mjs', import.meta.url), { type: 'module' });
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m && m.type === 'uwe-blocked') { diagnostics.blocked.push({ source: 'worker', ...m }); return; }
    const p = pending.get(m.id);
    if (!p) return;
    if (m.type === 'progress') { if (p.onProgress) p.onProgress(m.done, m.total); return; }
    pending.delete(m.id);
    if (m.ok) p.resolve(m.result); else { const e = new Error(m.error.message); e.code = m.error.code; e.recoverable = m.error.recoverable; p.reject(e); }
  };
  worker.onerror = () => {
    for (const p of pending.values()) { const e = new Error('The image worker stopped. Reload the page and open the photo again.'); e.code = 'E_WORKER'; p.reject(e); }
    pending.clear();
  };
}

function call(type, payload, transfer = [], onProgress) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, onProgress });
    if (!worker) startWorker(); // the set panel can be used before any photo is opened
    worker.postMessage({ id, type, payload }, transfer);
  });
}

// ---------- state ----------
let history = new History(identityState());
let orig = null; // {width, height, name, full:{width,height}, imageData}
let edited = null; // ImageData of the current edited preview
let hadImage = false;
let generated = null; // {fraction, regions, provenance (Uint8, preview size), width, height, version} while the photo holds generated pixels (M9)
let busy = false;

const canvas = $('preview');
const ctx = canvas.getContext('2d');

// What the view modules (masks, report, looks and sets, phrase box) can use. They never touch the history or the worker directly.
const listeners = { loaded: [], state: [], draw: [], generated: [] };
const app = {
  $, call, diagnostics,
  say: (m) => say(m), fail: (e) => fail(e), clearError: () => clearError(),
  get history() { return history; },
  get hasImage() { return hadImage; },
  get orig() { return orig; },
  get canvas() { return canvas; },
  on(ev, fn) { listeners[ev].push(fn); },
  emit(ev, arg) { for (const fn of listeners[ev]) fn(arg); },
  prepare: async () => {},
  // One complete edit: one history entry, sliders and preview follow.
  setState(next) { history.set(next); syncControls(); updateButtons(); requestRender(performance.now()); },
  requestRender: () => requestRender(performance.now()),
  redraw: () => draw(),
  undo: () => undo(), redo: () => redo(),
  autoCorrectState: async () => (await call('autocorrect', {})).state,
  // M9 generative mode: the pipeline worker now holds a source with generated pixels. img: {width, height, buffer}; gen: {fraction, regions, provenance} or null to go back to the photo as opened.
  get generated() { return generated; },
  get generatedFraction() { return generated ? generated.fraction : 0; },
  get holding() { return holding; },
  setWorking(img, gen) {
    orig.working = gen ? new ImageData(new Uint8ClampedArray(img.buffer), img.width, img.height) : null;
    generated = gen ? { ...gen, width: img.width, height: img.height, version: (generated ? generated.version : 0) + 1 } : null;
    requestRender(performance.now());
  },
  openSetPhoto: (index, name, state) => openBuffer(null, name, { type: 'setOpenFile', payload: { index } }, state),
};
function say(msg) { $('status').textContent = msg; }
function fail(e) {
  $('error').textContent = e && e.message ? e.message : 'Something went wrong. Your original is untouched.';
  say('');
}
function clearError() { $('error').textContent = ''; }

// ---------- controls ----------
const rows = new Map(); // param id -> {range, number}

function buildSliders() {
  const host = $('sliders');
  for (const key of Object.keys(GROUPS)) {
    const fs = document.createElement('fieldset');
    fs.className = 'group';
    const lg = document.createElement('legend');
    lg.textContent = GROUPS[key];
    fs.append(lg);
    for (const p of PARAMS.filter((x) => x.group === key)) {
      const box = document.createElement('div');
      box.className = 'control';
      const head = document.createElement('div');
      head.className = 'control-head';
      const label = document.createElement('label');
      label.className = 'control-label';
      label.htmlFor = `p-${p.id}`;
      label.textContent = p.label;
      head.append(label);
      const body = document.createElement('div');
      body.className = 'control-body';
      const range = document.createElement('input');
      range.type = 'range'; range.id = `p-${p.id}`; range.min = p.min; range.max = p.max; range.step = p.step; range.value = p.def;
      range.setAttribute('aria-describedby', `h-${p.id}`);
      const number = document.createElement('input');
      number.type = 'number'; number.id = `n-${p.id}`; number.min = p.min; number.max = p.max; number.step = p.step; number.value = p.def;
      number.setAttribute('aria-label', `${p.label}, value`);
      const reset = document.createElement('button');
      reset.type = 'button'; reset.textContent = 'Reset'; reset.setAttribute('aria-label', `Reset ${p.label}`);
      body.append(range, number, reset);
      const hint = document.createElement('p');
      hint.className = 'hint'; hint.id = `h-${p.id}`; hint.textContent = p.hint;
      box.append(head, body, hint);
      fs.append(box);
      rows.set(p.id, { range, number, reset });
      range.addEventListener('input', (ev) => { history.preview(setParam(history.state, p.id, Number(range.value))); syncControls(p.id); requestRender(ev.timeStamp, true); });
      range.addEventListener('change', (ev) => { history.commit(); updateButtons(); requestRender(ev.timeStamp, false); });
      number.addEventListener('change', () => { history.set(setParam(history.state, p.id, Number(number.value))); syncControls(); updateButtons(); requestRender(performance.now()); });
      reset.addEventListener('click', (ev) => { history.set(setParam(history.state, p.id, p.def)); syncControls(); updateButtons(); requestRender(ev.timeStamp); say(`${p.label} reset.`); });
    }
    host.append(fs);
  }
}

function syncControls(skipId) {
  for (const p of PARAMS) {
    const v = getParam(history.state, p.id);
    const r = rows.get(p.id);
    if (p.id !== skipId) r.range.value = v;
    r.number.value = v;
    r.range.setAttribute('aria-valuetext', `${p.label}, ${valueText(p, v)}`);
  }
}

function setControlsEnabled(on) {
  for (const r of rows.values()) { r.range.disabled = !on; r.number.disabled = !on; r.reset.disabled = !on; }
  $('view').disabled = !on;
  $('export').disabled = !on;
  $('auto').disabled = !on;
  updateButtons();
}

function updateButtons() {
  $('undo').disabled = !hadImage || !history.canUndo;
  $('redo').disabled = !hadImage || !history.canRedo;
  $('reset').disabled = !hadImage || isIdentity(history.state);
  app.emit('state');
}

// ---------- drawing ----------
function viewMode() { return document.querySelector('input[name="view"]:checked').value; }
let holding = false;

// Draws the edited image from column x0 to the right edge. While a slider is being dragged the worker sends a smaller preview (design 6.3 mitigation),
// which is scaled up here; after the drag ends the full preview replaces it.
let scratch = null;
function paintEdited(x0, w, h) {
  if (edited.width === w && edited.height === h) { ctx.putImageData(edited, 0, 0, x0, 0, w - x0, h); return; }
  scratch = scratch || document.createElement('canvas');
  scratch.width = edited.width; scratch.height = edited.height;
  scratch.getContext('2d').putImageData(edited, 0, 0);
  ctx.save();
  ctx.beginPath(); ctx.rect(x0, 0, w - x0, h); ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(scratch, 0, 0, w, h);
  ctx.restore();
}

function draw() {
  if (!orig || !edited) return;
  const mode = holding ? 'original' : viewMode();
  const w = orig.imageData.width, h = orig.imageData.height;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  let label = 'edited version';
  if (mode === 'original') { ctx.putImageData(orig.imageData, 0, 0); label = 'original version'; }
  else if (mode === 'edited') paintEdited(0, w, h);
  else {
    const x = Math.round((Number($('split').value) / 100) * w);
    ctx.putImageData(orig.imageData, 0, 0);
    if (x < w) paintEdited(x, w, h);
    label = `split view, original on the left and edited on the right, divider at ${$('split').value} percent`;
  }
  app.emit('draw', ctx);
  canvas.setAttribute('aria-label', `Preview of ${orig.name}, ${orig.full.width} by ${orig.full.height} pixels, showing the ${label}.`);
}

// ---------- rendering ----------
let renderWanted = false;
let renderStart = 0;
let rendering = false;
let afterPaint = [];

let renderDrag = false;
// drag = true: slider drag in progress, the worker may answer with the smaller drag preview. The newest request wins.
function requestRender(startTime, drag = false) {
  if (!hadImage) return;
  renderWanted = true;
  renderStart = startTime;
  renderDrag = drag;
  if (!rendering) pump();
}

async function pump() {
  rendering = true;
  try {
    while (renderWanted) {
      renderWanted = false;
      const start = renderStart;
      const drag = renderDrag;
      const state = history.state;
      if (isIdentity(state)) {
        const src = orig.working || orig.imageData; // the generative mode (Wide) replaces the working source; "original" stays the photo as opened
        edited = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
      } else {
        await app.prepare(state);
        const r = await call('render', { state, drag });
        edited = new ImageData(new Uint8ClampedArray(r.buffer), r.width, r.height);
        renderTimes.push({ ms: r.ms, drag, width: r.width, height: r.height });
      }
      draw();
      performance.measure(drag ? 'uwe-render-latency-drag' : 'uwe-render-latency-full', { start, end: performance.now() });
      const cbs = afterPaint; afterPaint = [];
      for (const cb of cbs) cb();
    }
  } catch (e) { fail(e); } finally { rendering = false; }
}

// ---------- loading ----------
async function openBuffer(buffer, name, via = null, initialState = null) {
  clearError();
  say('Opening the photo...');
  const t0 = performance.now();
  try {
    if (!worker) startWorker();
    const r = via ? await call(via.type, via.payload) : await call('load', { buffer, name }, [buffer]);
    const px = new ImageData(new Uint8ClampedArray(r.buffer), r.proxyWidth, r.proxyHeight);
    orig = { width: r.proxyWidth, height: r.proxyHeight, name, full: { width: r.width, height: r.height }, imageData: px, working: null };
    generated = null;
    edited = new ImageData(new Uint8ClampedArray(px.data), px.width, px.height);
    history = new History(identityState());
    if (initialState) history.set(initialState);
    hadImage = true;
    syncControls();
    setControlsEnabled(true);
    $('stage-empty').hidden = true;
    document.querySelector('input[name="view"][value="edited"]').checked = true;
    draw();
    showEstimate(r.estimate);
    if (initialState) requestRender(t0);
    app.emit('loaded', { width: r.proxyWidth, height: r.proxyHeight, name });
    performance.measure('uwe-load', { start: t0, end: performance.now() });
    const mp = ((r.width * r.height) / 1e6).toFixed(1);
    say(`Opened ${name}, ${r.width} by ${r.height} pixels (${mp} megapixels).${r.hadAlpha ? ' Transparent areas were filled with white.' : ''} Decode ${Math.round(r.decodeMs)} ms, analysis ${Math.round(r.analyseMs)} ms.`);
    diagnostics.lastLoad = { width: r.width, height: r.height, decodeMs: r.decodeMs, analyseMs: r.analyseMs, totalMs: performance.now() - t0 };
  } catch (e) { fail(e); }
}

async function openFile(file) {
  if (!file) return;
  userChose = true;
  const buf = await file.arrayBuffer();
  await openBuffer(buf, file.name);
}

function showEstimate(est) {
  const d = describeEstimate(est);
  $('estimate-summary').textContent = `${d.summary} ${d.blueLine}`;
  const tb = $('estimate-table').querySelector('tbody');
  tb.textContent = '';
  for (const [k, v] of d.lines) {
    const tr = document.createElement('tr');
    const th = document.createElement('th'); th.scope = 'row'; th.textContent = k;
    const td = document.createElement('td'); td.textContent = v;
    tr.append(th, td); tb.append(tr);
  }
  $('estimate-table').hidden = false;
  $('estimate-method').textContent = `Estimated from the open photo before any edit. ${d.method}`;
}

// ---------- actions ----------
async function autoCorrect(ev) {
  if (!hadImage || busy) return;
  const start = ev && ev.timeStamp ? ev.timeStamp : performance.now();
  busy = true;
  try {
    const r = await call('autocorrect', {});
    history.set(r.state);
    syncControls(); updateButtons();
    afterPaint.push(() => {
      performance.measure('uwe-autocorrect', { start, end: performance.now() });
      say('Auto-correct applied. The sliders show the settings it chose. Undo returns to the previous state.');
    });
    requestRender(start);
  } catch (e) { fail(e); } finally { busy = false; }
}

function undo() {
  if (!history.undo()) return;
  syncControls(); updateButtons(); requestRender(performance.now()); say('Undid the last change.');
}
function redo() {
  if (!history.redo()) return;
  syncControls(); updateButtons(); requestRender(performance.now()); say('Redid the change.');
}
function resetAll(ev) {
  history.set(identityState());
  syncControls(); updateButtons(); requestRender(ev.timeStamp); say('All adjustments reset. The photo is back to the original.');
}

async function exportPhoto(ev) {
  if (!hadImage || busy) return;
  busy = true;
  const start = ev.timeStamp;
  clearError();
  const format = $('format').value;
  const quality = Math.min(100, Math.max(50, Number($('quality').value) || 92)) / 100;
  $('export').disabled = true;
  try {
    say('Exporting the full-size photo: 0 percent.');
    await app.prepare(history.state);
    const r = await call('export', { state: history.state, format, quality }, [], (done, total) => {
      if (done === total || done % 4 === 0) say(`Exporting the full-size photo: ${Math.round((done / total) * 100)} percent.`);
    });
    const blob = new Blob([r.buffer], { type: r.mime });
    const base = orig.name.replace(/\.[^.]+$/, '') || 'photo';
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = `${base}-corrected${generated ? '-generative' : ''}.${format === 'png' ? 'png' : 'jpg'}`; // AC-23: generated pixels are named in the file name
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    performance.measure('uwe-export', { start, end: performance.now() });
    diagnostics.lastExport = { width: r.width, height: r.height, bytes: r.buffer.byteLength, renderMs: r.renderMs, encodeMs: r.encodeMs, totalMs: performance.now() - start };
    say(`Exported ${a.download}: ${r.width} by ${r.height} pixels, ${(r.buffer.byteLength / 1e6).toFixed(1)} MB. Metadata was removed.`);
  } catch (e) { fail(e); } finally { busy = false; $('export').disabled = !hadImage; }
}

async function loadSample() {
  userChose = true;
  clearError();
  say('Loading the synthetic sample...');
  try {
    const res = await fetch('data/samples/synthetic-reef.png');
    if (!res.ok) throw new Error('The sample could not be loaded.');
    await openBuffer(await res.arrayBuffer(), 'synthetic-reef.png');
  } catch (e) { fail(e); }
}

// M11: the landing opens on a public-domain NOAA photograph (data/samples/ATTRIBUTION.md), so there is something to act on at once. A photo the user chose first is never replaced.
let userChose = false;
async function loadLandingSample(force = false) {
  if (force) userChose = true;
  clearError();
  say('Loading the sample photo...');
  try {
    const res = await fetch('data/samples/diver-on-reef.jpg');
    if (!res.ok) throw new Error('The sample photo could not be loaded. You can still open your own photo.');
    const buf = await res.arrayBuffer();
    if (userChose && !force) return;
    await openBuffer(buf, 'diver-on-reef.jpg');
  } catch (e) { fail(e); }
}
app.openLandingSample = () => loadLandingSample(true);

// ---------- wiring ----------
buildSliders();
setControlsEnabled(false);
$('file').addEventListener('change', (e) => openFile(e.target.files[0]));
$('sample').addEventListener('click', loadSample);
$('sample-photo').addEventListener('click', () => loadLandingSample(true));
$('auto').addEventListener('click', autoCorrect);
$('undo').addEventListener('click', undo);
$('redo').addEventListener('click', redo);
$('reset').addEventListener('click', resetAll);
$('export').addEventListener('click', exportPhoto);
$('format').addEventListener('change', () => { $('quality').disabled = $('format').value === 'png'; });
for (const r of document.querySelectorAll('input[name="view"]')) r.addEventListener('change', draw);
$('split').addEventListener('input', () => {
  $('split').setAttribute('aria-valuetext', `${$('split').value} percent`);
  document.querySelector('input[name="view"][value="split"]').checked = true;
  draw();
});

// Hold to compare: pointer or keyboard (Space or Enter held down).
const hold = $('hold');
const holdOn = () => { holding = true; draw(); };
const holdOff = () => { holding = false; draw(); };
hold.addEventListener('pointerdown', holdOn);
hold.addEventListener('pointerup', holdOff);
hold.addEventListener('pointerleave', holdOff);
hold.addEventListener('blur', holdOff);
hold.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) holdOn(); } });
hold.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') holdOff(); });

document.addEventListener('keydown', (e) => {
  const t = e.target;
  if (t && t.tagName === 'INPUT' && (t.type === 'number' || t.type === 'text')) return;
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
  else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
});

// Drag and drop onto the preview area.
const dz = $('dropzone');
for (const t of ['dragenter', 'dragover']) dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.add('over'); });
for (const t of ['dragleave', 'drop']) dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.remove('over'); });
dz.addEventListener('drop', (e) => { const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) openFile(f); });

// Service worker: network gate (same-origin allowlist). The editor does not depend on it.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'uwe-blocked') diagnostics.blocked.push({ source: 'service-worker', ...e.data }); });
  navigator.serviceWorker.register('sw.js', { type: 'module', scope: './' })
    .then(() => { diagnostics.serviceWorker = 'registered'; })
    .catch(() => { diagnostics.serviceWorker = 'failed'; });
}

initMasks(app);
initReport(app);
initSet(app);
initPhrase(app);
// M8: optional Standard downloads. Nothing is requested from the models folder until the user consents in the Models panel.
initModels(app).catch(() => {});
initStandard(app);
// M9: Wide. The language model for the phrase box and the generative object-removal mode; both appear only when their download is installed.
initWide(app);
initGenerative(app);
initLanding(app);
loadLandingSample();
