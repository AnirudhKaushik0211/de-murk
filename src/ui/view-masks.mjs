// Regions and masks panel (M4, design 9.1, 11.4, 16; FR-21, AC-16). The page owns the masks (editing and the overlay); a copy is sent to the worker
// when a region edit that uses it needs rendering. Tools: brush (pointer only, declared), rectangle and ellipse (pointer or keyboard), invert, grow,
// shrink, clear, a per-mask undo, and the rough water estimate (labelled "estimated, rough").
import { MaskStore, applyShape, brushStroke, invertMask, growMask, shrinkMask, maskCoverage } from '../pipeline/masks.mjs';
import { REGION_OP_RANGES, REGION_OP_IDS, MAX_REGIONS, MAX_FEATHER, cloneState } from '../core/schema.mjs';
import { UweError } from '../core/errors.mjs';
export const DEFAULT_FEATHER = 8;
const SOURCE_TEXT = { manual: 'drawn by you', 'heuristic-water': 'estimated, rough', clipseg: 'text-prompted' };
const OP_LABEL = { exposure: 'Exposure (EV)', contrast: 'Contrast', saturation: 'Saturation', temp: 'Temperature', tint: 'Tint', red_recovery: 'Red recovery' };
const OP_STEP = { exposure: 0.05 };
export function initMasks(app) {
  const $ = app.$;
  let store = null;
  let selectedId = null;
  let draft = null; // {kind, add, cx, cy, w, h} as fractions of the photo
  const synced = new Map(); // mask id -> version the worker has
  const overlayCache = { key: '', canvas: null };
  const el = { select: $('mask-select'), name: $('mask-name'), info: $('mask-info') };
  const tool = () => document.querySelector('input[name="tool"]:checked').value;
  const selected = () => (store && selectedId ? store.get(selectedId) : null);
  const say = (m) => app.say(m);
  // ---------- API used by the phrase box ----------
  app.masks = {
    labels: () => (store ? store.list().map((m) => m.label) : []),
    byLabel: (l) => (store ? store.byLabel(l) : null),
    // M9: the generative mode lists the masks and sends one to the worker (a mask there is the area to fill)
    list: () => (store ? store.list().map((m) => ({ id: m.id, label: m.label, source: m.source })) : []),
    get: (id) => (store ? store.get(id) : null),
    selectedId: () => selectedId,
    async sync(id) {
      const m = store && store.get(id);
      if (!m) throw new UweError('E_STATE', 'That mask is gone.');
      const copy = m.data.slice();
      await app.call('setMask', { id: m.id, w: m.w, h: m.h, version: m.version, buffer: copy.buffer }, [copy.buffer]);
      synced.set(m.id, m.version);
      return m;
    },
    select(id) { selectedId = id; refresh(); app.redraw(); },
    async ensureWater() {
      const have = store && store.byLabel('water');
      if (have) return have;
      return estimateWater(true);
    },
    // Adds a region edit for an accepted mask, as one history entry.
    addRegion(maskId, ops, feather = DEFAULT_FEATHER) {
      const next = cloneState(app.history.state);
      if (next.regions.length >= MAX_REGIONS) throw new UweError('E_LIMIT', `At most ${MAX_REGIONS} region edits fit in one photo.`);
      const clean = {};
      for (const k of REGION_OP_IDS) if (ops[k]) { const [lo, hi] = REGION_OP_RANGES[k]; clean[k] = Math.min(hi, Math.max(lo, ops[k])); }
      next.regions.push({ mask: maskId, feather, ops: clean });
      const m = store.get(maskId);
      if (m) m.pending = false;
      app.setState(next);
    },
    // M8: a mask proposed by the Regions download (text-prompted, rough). It replaces an earlier proposal of the same name and is pending until accepted.
    propose(label, data, coverage) {
      if (!store) return null;
      let m = store.byLabel(label);
      if (m && m.source !== 'manual') { store.edit(m.id, (d) => d.set(data)); m.source = 'clipseg'; }
      else m = store.create({ label: m ? `${label} proposed`.slice(0, 40) : label, source: 'clipseg', data });
      m.pending = !app.history.state.regions.some((r) => r.mask === m.id);
      selectedId = m.id;
      afterMaskChange(m.id);
      return Object.assign(m, { coverage });
    },
    // Removes a mask that was only made for a plan and never accepted.
    discardIfPending(id) {
      const m = store && store.get(id);
      if (m && m.pending && !app.history.state.regions.some((r) => r.mask === id)) { store.remove(id); synced.delete(id); if (selectedId === id) selectedId = null; refresh(); app.redraw(); }
    },
    usedMasks(state) {
      if (!store) return [];
      const seen = new Set();
      const out = [];
      for (const r of state.regions) if (!seen.has(r.mask) && store.get(r.mask)) { seen.add(r.mask); out.push({ id: r.mask, label: store.get(r.mask).label }); }
      return out;
    },
  };
  // ---------- syncing masks to the worker before a render or an export ----------
  app.prepare = async (state) => {
    if (!store) return;
    for (const r of state.regions) {
      const m = store.get(r.mask);
      if (!m) throw new UweError('E_STATE', 'A region edit refers to a mask that is gone.');
      if (synced.get(m.id) === m.version) continue;
      const copy = m.data.slice();
      await app.call('setMask', { id: m.id, w: m.w, h: m.h, version: m.version, buffer: copy.buffer }, [copy.buffer]);
      synced.set(m.id, m.version);
    }
  };
  // ---------- list, info, enabled state ----------
  function refresh() {
    const list = store ? store.list() : [];
    el.select.textContent = '';
    if (!list.length) { const o = document.createElement('option'); o.value = ''; o.textContent = 'No masks yet'; el.select.append(o); }
    for (const m of list) {
      const o = document.createElement('option');
      o.value = m.id; o.textContent = `${m.label} (${SOURCE_TEXT[m.source]})`;
      el.select.append(o);
    }
    if (!list.some((m) => m.id === selectedId)) selectedId = list.length ? list[list.length - 1].id : null;
    if (selectedId) el.select.value = selectedId;
    const m = selected();
    const has = !!app.hasImage;
    el.select.disabled = !has || !list.length;
    for (const id of ['mask-new', 'mask-water', 'mask-overlay']) $(id).disabled = !has;
    el.name.disabled = !has;
    $('mask-tools').disabled = !m;
    $('shape-editor').disabled = !m;
    for (const id of ['mask-rename', 'mask-invert', 'mask-grow', 'mask-shrink', 'mask-clear', 'mask-amount']) $(id).disabled = !m;
    $('mask-undo').disabled = !store || !store.canUndo;
    $('mask-redo').disabled = !store || !store.canRedo;
    $('region-add').disabled = !m;
    for (const input of document.querySelectorAll('#region-new input')) input.disabled = !m;
    if (!has) el.info.textContent = 'Open a photo to make masks.';
    else if (!m) el.info.textContent = 'No mask yet. Type a name and choose New empty mask, or choose Estimate water (rough).';
    else {
      const cov = Math.round(maskCoverage(m.data) * 100);
      el.info.textContent = `Mask "${m.label}": ${SOURCE_TEXT[m.source]}${m.source === 'heuristic-water' ? ' (a rough guess, check it and correct it)' : ''}. It covers ${cov} % of the photo.${m.pending ? ' Waiting for you to accept it.' : ''}`;
    }
    const draftOn = !!draft;
    for (const id of ['shape-keys', 'shape-apply', 'shape-cancel']) $(id).disabled = !draftOn || !m;
    $('shape-start').disabled = !m;
  }
  function afterMaskChange(id) {
    overlayCache.key = '';
    if (app.history.state.regions.some((r) => r.mask === id)) app.requestRender();
    refresh();
    app.redraw();
  }
  function guard(fn) { try { return fn(); } catch (e) { app.fail(e); return null; } }
  // ---------- creating and estimating ----------
  async function estimateWater(pending = false) {
    app.clearError();
    say('Estimating the water (rough)...');
    try {
      const r = await app.call('estimateWater', {});
      if (!r.found) { say('No water-coloured area touching the frame edge was found. Draw a mask instead.'); return null; }
      const data = new Uint8Array(r.buffer);
      let m = store.byLabel('water');
      if (m) { store.edit(m.id, (d) => d.set(data)); m.source = 'heuristic-water'; }
      else { m = store.create({ label: 'water', source: 'heuristic-water', data, id: 'water' }); }
      m.pending = pending;
      selectedId = m.id;
      say(`Water mask estimated (rough): it covers ${Math.round(r.coverage * 100)} % of the photo. Check it on the preview and correct it with the tools.`);
      afterMaskChange(m.id);
      return m;
    } catch (e) { app.fail(e); return null; }
  }
  $('mask-water').addEventListener('click', () => estimateWater(false));
  $('mask-new').addEventListener('click', () => guard(() => {
    const m = store.create({ label: el.name.value, source: 'manual' });
    selectedId = m.id; say(`Mask "${m.label}" created. Choose a tool and draw, or make a rectangle or ellipse.`); refresh(); app.redraw();
  }));
  $('mask-rename').addEventListener('click', () => guard(() => { const m = store.rename(selectedId, el.name.value); say(`Renamed to "${m.label}".`); refresh(); }));
  el.select.addEventListener('change', () => { selectedId = el.select.value || null; draft = null; refresh(); app.redraw(); });
  $('mask-overlay').addEventListener('change', () => app.redraw());
  // ---------- mask operations ----------
  const amount = () => Math.max(1, Math.min(64, Math.round(Number($('mask-amount').value) || 6)));
  $('mask-invert').addEventListener('click', () => { store.edit(selectedId, (d) => invertMask(d)); say('Mask inverted.'); afterMaskChange(selectedId); });
  $('mask-grow').addEventListener('click', () => { store.edit(selectedId, (d, w, h) => growMask(d, w, h, amount())); say(`Mask grown by ${amount()} pixels.`); afterMaskChange(selectedId); });
  $('mask-shrink').addEventListener('click', () => { store.edit(selectedId, (d, w, h) => shrinkMask(d, w, h, amount())); say(`Mask shrunk by ${amount()} pixels.`); afterMaskChange(selectedId); });
  $('mask-clear').addEventListener('click', () => { store.edit(selectedId, (d) => d.fill(0)); say('Mask cleared.'); afterMaskChange(selectedId); });
  $('mask-undo').addEventListener('click', () => { const m = store.undo(); if (m) { selectedId = m.id; say('Undid the last mask edit.'); afterMaskChange(m.id); } });
  $('mask-redo').addEventListener('click', () => { const m = store.redo(); if (m) { selectedId = m.id; say('Redid the mask edit.'); afterMaskChange(m.id); } });
  // ---------- brush (pointer) ----------
  const canvas = app.canvas;
  let stroke = null;
  const toCanvas = (e) => { const r = canvas.getBoundingClientRect(); return { x: ((e.clientX - r.left) * canvas.width) / r.width, y: ((e.clientY - r.top) * canvas.height) / r.height }; };
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    const m = selected();
    if (!m || e.button !== 0 || !app.hasImage) return;
    const t = tool();
    const p = toCanvas(e);
    if (t.startsWith('brush')) {
      store.beginEdit(m.id);
      stroke = { add: t === 'brush-add', points: [p] };
      brushStroke(m.data, m.w, m.h, stroke.points, Number($('brush-size').value) / 2 || 12, Number($('brush-hardness').value), stroke.add);
      canvas.setPointerCapture(e.pointerId);
      overlayCache.key = ''; app.redraw();
    } else {
      drag = { x: p.x, y: p.y, add: t.endsWith('add'), kind: t.startsWith('rect') ? 'rect' : 'ellipse' };
      canvas.setPointerCapture(e.pointerId);
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const m = selected();
    if (stroke && m) {
      const p = toCanvas(e);
      brushStroke(m.data, m.w, m.h, [stroke.points[stroke.points.length - 1], p], Number($('brush-size').value) / 2 || 12, Number($('brush-hardness').value), stroke.add);
      stroke.points.push(p);
      overlayCache.key = ''; app.redraw();
    } else if (drag && m) {
      const p = toCanvas(e);
      setDraft({ kind: drag.kind, add: drag.add, cx: (drag.x + p.x) / 2 / m.w, cy: (drag.y + p.y) / 2 / m.h, w: Math.max(0.01, Math.abs(p.x - drag.x) / m.w), h: Math.max(0.01, Math.abs(p.y - drag.y) / m.h) });
    }
  });
  const endPointer = () => {
    if (stroke) { const id = selectedId; stroke = null; store.touch(id); say('Brush stroke added to the mask.'); afterMaskChange(id); }
    if (drag) { drag = null; if (draft) { say('Shape drafted. Adjust it with the numbers or keys, then Apply shape.'); } }
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  // ---------- rectangle and ellipse: numbers and keys ----------
  const pct = (x) => Math.round(x * 100);
  function syncShapeInputs() {
    if (!draft) return;
    $('shape-cx').value = pct(draft.cx); $('shape-cy').value = pct(draft.cy); $('shape-w').value = pct(draft.w); $('shape-h').value = pct(draft.h);
  }
  function setDraft(d) { draft = d; syncShapeInputs(); refresh(); app.redraw(); }
  $('shape-start').addEventListener('click', () => {
    const t = tool();
    if (t.startsWith('brush')) { say('Choose a rectangle or an ellipse tool first.'); return; }
    setDraft({ kind: t.startsWith('rect') ? 'rect' : 'ellipse', add: t.endsWith('add'), cx: 0.5, cy: 0.5, w: 0.3, h: 0.3 });
    say(`Shape started: ${draft.kind}, ${draft.add ? 'adding to' : 'erasing from'} the mask. Centre ${pct(draft.cx)} %, ${pct(draft.cy)} %, size ${pct(draft.w)} by ${pct(draft.h)} %.`);
    $('shape-keys').focus();
  });
  for (const [id, key, lo] of [['shape-cx', 'cx', 0], ['shape-cy', 'cy', 0], ['shape-w', 'w', 1], ['shape-h', 'h', 1]]) {
    $(id).addEventListener('change', () => { if (!draft) return; draft[key] = Math.min(100, Math.max(lo, Number($(id).value) || lo)) / 100; syncShapeInputs(); app.redraw(); });
  }
  function applyDraft() {
    if (!draft || !selected()) return;
    const d = draft;
    store.edit(selectedId, (data, w, h) => applyShape(data, w, h, d, d.add));
    draft = null;
    say(`${d.kind === 'rect' ? 'Rectangle' : 'Ellipse'} ${d.add ? 'added to' : 'erased from'} the mask.`);
    afterMaskChange(selectedId);
  }
  function cancelDraft() { if (!draft) return; draft = null; say('Shape cancelled.'); refresh(); app.redraw(); $('shape-start').focus(); }
  $('shape-apply').addEventListener('click', applyDraft);
  $('shape-cancel').addEventListener('click', cancelDraft);
  $('shape-keys').addEventListener('keydown', (e) => {
    if (!draft) return;
    const step = 0.01;
    const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
    let handled = true;
    if (e.key === 'Enter') applyDraft();
    else if (e.key === 'Escape') cancelDraft();
    else if (e.key.startsWith('Arrow')) {
      const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
      const dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;
      if (e.shiftKey) { draft.w = clamp(draft.w + dx, 0.01, 1); draft.h = clamp(draft.h + dy, 0.01, 1); }
      else { draft.cx = clamp(draft.cx + dx, 0, 1); draft.cy = clamp(draft.cy + dy, 0, 1); }
      syncShapeInputs(); app.redraw();
      say(`Shape centre ${pct(draft.cx)} %, ${pct(draft.cy)} %, size ${pct(draft.w)} by ${pct(draft.h)} %.`);
    } else handled = false;
    if (handled) e.preventDefault();
  });
  // ---------- overlay ----------
  function overlayFor(m) {
    const key = `${m.id}:${m.version}`;
    if (overlayCache.key === key && overlayCache.canvas) return overlayCache.canvas;
    const c = overlayCache.canvas && overlayCache.canvas.width === m.w && overlayCache.canvas.height === m.h ? overlayCache.canvas : document.createElement('canvas');
    c.width = m.w; c.height = m.h;
    const g = c.getContext('2d');
    const img = g.createImageData(m.w, m.h);
    for (let i = 0; i < m.data.length; i++) {
      const a = m.data[i];
      if (!a) continue;
      const x = i % m.w, y = (i - x) / m.w;
      const hatch = ((x + y) >> 3) & 1; // diagonal stripes, so the mask is not shown by colour alone
      const p = i * 4;
      img.data[p] = hatch ? 110 : 240; img.data[p + 1] = hatch ? 0 : 40; img.data[p + 2] = hatch ? 70 : 150;
      img.data[p + 3] = Math.round(a * (hatch ? 0.8 : 0.5));
    }
    g.putImageData(img, 0, 0);
    overlayCache.key = key; overlayCache.canvas = c;
    return c;
  }
  app.on('draw', (g) => {
    const m = selected();
    if (m && $('mask-overlay').checked) g.drawImage(overlayFor(m), 0, 0);
    if (draft && m) {
      const w = m.w, h = m.h;
      g.save();
      const x = (draft.cx - draft.w / 2) * w, y = (draft.cy - draft.h / 2) * h, dw = draft.w * w, dh = draft.h * h;
      for (const [col, lw] of [['#000000', 5], [draft.add ? '#ffffff' : '#ffd400', 2]]) {
        g.setLineDash([8, 5]); g.lineWidth = lw; g.strokeStyle = col;
        g.beginPath();
        if (draft.kind === 'rect') g.rect(x, y, dw, dh); else g.ellipse(draft.cx * w, draft.cy * h, dw / 2, dh / 2, 0, 0, Math.PI * 2);
        g.stroke();
      }
      g.restore();
    }
  });
  // ---------- region edits: the form for a new one, and the list ----------
  function field(host, key, label, value, dataKey, onChange) {
    const wrap = document.createElement('div');
    const l = document.createElement('label');
    const id = `f-${dataKey}`;
    l.htmlFor = id; l.textContent = label;
    const i = document.createElement('input');
    i.type = 'number'; i.id = id; i.dataset.key = dataKey; i.value = value;
    if (key === 'feather') { i.min = 0; i.max = MAX_FEATHER; i.step = 1; }
    else { const [lo, hi] = REGION_OP_RANGES[key]; i.min = lo; i.max = hi; i.step = OP_STEP[key] || 0.01; }
    if (onChange) i.addEventListener('change', () => onChange(key, Number(i.value)));
    wrap.append(l, i);
    host.append(wrap);
    return i;
  }
  const newInputs = {};
  const newHost = $('region-new');
  newInputs.feather = field(newHost, 'feather', 'Feather (pixels)', DEFAULT_FEATHER, 'new-feather');
  for (const k of REGION_OP_IDS) newInputs[k] = field(newHost, k, OP_LABEL[k], 0, `new-${k}`);
  $('region-add').addEventListener('click', () => guard(() => {
    const ops = {};
    for (const k of REGION_OP_IDS) { const v = Number(newInputs[k].value); if (Number.isFinite(v) && v !== 0) ops[k] = v; }
    if (!Object.keys(ops).length) throw new UweError('E_REGION', 'Set at least one value for the region edit first.');
    const m = selected();
    if (!m) throw new UweError('E_REGION', 'Choose or make a mask first.');
    if (maskCoverage(m.data) === 0) throw new UweError('E_REGION', 'The mask is empty. Draw something in it first.');
    app.clearError();
    const f = Math.min(MAX_FEATHER, Math.max(0, Math.round(Number(newInputs.feather.value) || 0)));
    app.masks.addRegion(m.id, ops, f);
    say(`Region edit added for mask "${m.label}". It is region ${app.history.state.regions.length} in the list.`);
  }));
  let listSig = '';
  function renderRegionList() {
    if (!app.hasImage) return;
    const regions = app.history.state.regions;
    const sig = JSON.stringify(regions) + (store ? store.list().map((m) => m.id + m.label).join() : '');
    if (sig === listSig) return;
    listSig = sig;
    const active = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : null;
    const ol = $('region-list');
    ol.textContent = '';
    regions.forEach((r, i) => {
      const li = document.createElement('li');
      const m = store && store.get(r.mask);
      const title = document.createElement('p');
      title.textContent = `Region ${i + 1}: mask "${m ? m.label : r.mask}"`;
      title.className = 'done';
      const fields = document.createElement('div');
      fields.className = 'region-fields';
      const change = (key, value) => {
        const next = cloneState(app.history.state);
        const reg = next.regions[i];
        if (key === 'feather') reg.feather = Math.min(MAX_FEATHER, Math.max(0, Math.round(value) || 0));
        else { const [lo, hi] = REGION_OP_RANGES[key]; const v = Math.min(hi, Math.max(lo, value || 0)); if (v === 0) delete reg.ops[key]; else reg.ops[key] = v; }
        app.setState(next);
      };
      field(fields, 'feather', `Region ${i + 1} feather (pixels)`, r.feather, `r${i}-feather`, change);
      for (const k of REGION_OP_IDS) field(fields, k, `Region ${i + 1} ${OP_LABEL[k].toLowerCase()}`, r.ops[k] || 0, `r${i}-${k}`, change);
      const rm = document.createElement('button');
      rm.type = 'button'; rm.className = 'secondary'; rm.textContent = `Remove region ${i + 1}`;
      rm.addEventListener('click', () => { const next = cloneState(app.history.state); next.regions.splice(i, 1); app.setState(next); say(`Region ${i + 1} removed.`); });
      li.append(title, fields, rm);
      ol.append(li);
    });
    if (active) { const t = ol.querySelector(`[data-key="${active}"]`); if (t) t.focus(); }
  }
  // ---------- lifecycle ----------
  app.on('loaded', ({ width, height }) => {
    store = new MaskStore(width, height);
    synced.clear(); selectedId = null; draft = null; overlayCache.key = ''; listSig = '';
    refresh(); renderRegionList();
  });
  app.on('state', () => { renderRegionList(); });
  refresh();
}
