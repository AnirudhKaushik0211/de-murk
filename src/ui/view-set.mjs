// Reference match, looks and set mode (M5, design 9.2, 9.3; FR-17, FR-18, FR-19). Pixel work is in the worker; this file reads and writes the small look
// files, shows the strip of photos, and draws the consistency report. A look file holds slider values and target colour statistics, never pixels or masks.
import { parseLookText, lookErrorMessage, cloneState, LOOK_MAX_BYTES } from '../core/schema.mjs';
const safeName = (s) => (s.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-') || 'look').slice(0, 40);
export function initSet(app) {
  const $ = app.$;
  let loadedLook = null;
  let items = []; // {name, width, height, before: ImageData, after: ImageData|null}
  const asIs = new Set();
  let busy = false;
  function download(name, mime, text) {
    const blob = new Blob([text], { type: mime });
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url; a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  function refreshEnabled() {
    const has = app.hasImage;
    for (const id of ['ref-file', 'ref-strength', 'look-name', 'look-mode', 'look-save']) $(id).disabled = !has;
    $('ref-clear').disabled = !has || !app.history.state.global.colour_match;
    $('look-apply').disabled = !has || !loadedLook;
    $('set-apply').disabled = !items.length || !loadedLook || busy;
    $('set-clear').disabled = !items.length || busy;
  }
  // ---------- reference match ----------
  async function matchReference(file) {
    if (!file || !app.hasImage) return;
    app.clearError();
    app.say('Reading the reference photo...');
    try {
      const strength = Math.min(1, Math.max(0, Number($('ref-strength').value) || 0.8));
      const buffer = await file.arrayBuffer();
      const r = await app.call('matchReference', { buffer, state: app.history.state, strength }, [buffer]);
      const next = cloneState(app.history.state);
      next.global.colour_match = r.colour_match;
      app.setState(next);
      const f = (a) => a.map((x) => x.toFixed(2)).join(', ');
      $('ref-info').textContent = `Matched to ${file.name} at strength ${strength}. Lightness, green-red and blue-yellow scale: ${f(r.colour_match.lab_scale)}. Shift: ${f(r.colour_match.lab_shift)}. Change the strength or remove the match at any time. Undo also works.`;
      app.say(`Reference match applied from ${file.name}. Undo returns to the previous colours.`);
    } catch (e) { app.fail(e); } finally { $('ref-file').value = ''; }
  }
  $('ref-file').addEventListener('change', (e) => matchReference(e.target.files[0]));
  $('ref-strength').addEventListener('change', () => {
    const cm = app.history.state.global.colour_match;
    if (!cm) return;
    const next = cloneState(app.history.state);
    next.global.colour_match.strength = Math.min(1, Math.max(0, Number($('ref-strength').value) || 0));
    app.setState(next);
    app.say(`Match strength ${next.global.colour_match.strength}.`);
  });
  $('ref-clear').addEventListener('click', () => {
    const next = cloneState(app.history.state);
    next.global.colour_match = null;
    app.setState(next);
    $('ref-info').textContent = 'The reference match was removed.';
    app.say('Reference match removed.');
  });
  // ---------- looks ----------
  $('look-save').addEventListener('click', async () => {
    app.clearError();
    try {
      const name = $('look-name').value;
      const r = await app.call('lookFromImage', { name, mode: $('look-mode').value, state: app.history.state });
      const text = JSON.stringify(r.look, null, 1);
      download(`${safeName(r.look.name)}.uwlook.json`, 'application/json', text);
      loadedLook = r.look;
      showLook(`Look "${r.look.name}" saved (${text.length} bytes) and loaded. Regions and masks are not stored.`);
      app.say(`Look "${r.look.name}" saved as a small JSON file.`);
    } catch (e) { app.fail(e); }
  });
  function showLook(prefix) {
    const l = loadedLook;
    $('look-info').textContent = `${prefix} Look "${l.name}", default ${l.mode === 'adaptive' ? 'same target' : 'same parameters'}, ${l.target ? 'with target colour statistics' : 'without target statistics'}.`;
    refreshEnabled();
  }
  $('look-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    app.clearError();
    try {
      if (file.size > LOOK_MAX_BYTES) { app.fail(new Error(lookErrorMessage([{ path: '$', message: 'is larger than 64 KB' }]))); return; } // refused without reading it
      const r = parseLookText(await file.text());
      if (!r.ok) { app.fail(new Error(lookErrorMessage(r.errors))); return; }
      loadedLook = r.value;
      showLook(`Loaded ${file.name}.`);
      app.say(`Look "${loadedLook.name}" loaded.`);
    } catch (err) { app.fail(new Error('This look file could not be read.')); } finally { $('look-file').value = ''; }
  });
  $('look-apply').addEventListener('click', async () => {
    if (!loadedLook || !app.hasImage) return;
    app.clearError();
    try {
      let state;
      if (loadedLook.mode === 'adaptive') {
        if (!loadedLook.target) throw new Error('This look has no target statistics, so it cannot be fitted.');
        app.say('Fitting the look to this photo...');
        state = (await app.call('fitCurrent', { look: loadedLook })).state;
      } else state = cloneState(loadedLook.state);
      state.regions = cloneState(app.history.state).regions;
      app.setState(state);
      app.say(`Look "${loadedLook.name}" applied to this photo (${loadedLook.mode === 'adaptive' ? 'same target' : 'same parameters'}). Undo returns to the previous settings.`);
    } catch (e) { app.fail(e); }
  });
  // ---------- set ----------
  const toCanvas = (img, label) => {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    c.getContext('2d').putImageData(img, 0, 0);
    c.setAttribute('role', 'img'); c.setAttribute('aria-label', label);
    return c;
  };
  const imageData = (t) => new ImageData(new Uint8ClampedArray(t.buffer), t.width, t.height);
  function renderStrip(rep) {
    const ul = $('set-strip');
    ul.textContent = '';
    items.forEach((it, i) => {
      const li = document.createElement('li');
      const shown = it.after || it.before;
      const c = toCanvas(shown, `${it.name}, ${it.after ? 'after the look' : 'original'}`);
      const name = document.createElement('div'); name.textContent = it.name;
      li.append(c, name);
      if (rep) {
        const d = rep.after.perImage[i];
        const info = document.createElement('div');
        info.textContent = `${d.distance.toFixed(1)} from the set's median colour `;
        if (d.outlier) { const b = document.createElement('span'); b.className = 'badge'; b.textContent = 'Outlier'; info.append(b); }
        li.append(info);
      }
      const row = document.createElement('div');
      const lab = document.createElement('label'); lab.className = 'inline';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = asIs.has(i); cb.dataset.key = `asis-${i}`;
      cb.addEventListener('change', () => { if (cb.checked) asIs.add(i); else asIs.delete(i); app.say(`${it.name}: ${cb.checked ? 'will use the look exactly as saved' : 'will be fitted'} the next time you apply.`); });
      lab.append(cb, document.createTextNode(' Use the look as saved'));
      row.append(lab);
      const open = document.createElement('button');
      open.type = 'button'; open.className = 'secondary'; open.textContent = 'Open in editor';
      open.setAttribute('aria-label', `Open ${it.name} in the editor`);
      open.addEventListener('click', () => app.openSetPhoto(i, it.name, it.state || null));
      li.append(row, open);
      ul.append(li);
    });
  }
  async function addFiles(files) {
    if (!files.length) return;
    app.clearError();
    busy = true; refreshEnabled();
    const problems = [];
    let n = 0;
    for (const f of files) {
      n++;
      app.say(`Adding photo ${n} of ${files.length}: ${f.name}`);
      try {
        const buffer = await f.arrayBuffer();
        const r = await app.call('setAdd', { buffer, name: f.name }, [buffer]);
        items.push({ name: r.name, width: r.width, height: r.height, before: imageData(r.thumb), after: null, state: null });
      } catch (e) { problems.push(`${f.name}: ${e.message}`); }
    }
    busy = false;
    $('set-report').hidden = true;
    renderStrip(null);
    refreshEnabled();
    app.say(`${items.length} photo${items.length === 1 ? '' : 's'} in the set.${problems.length ? ' Not added: ' + problems.join('; ') : ''}`);
    if (problems.length) app.fail(new Error('Some files were not added: ' + problems.join('; ')));
    $('set-files').value = '';
  }
  $('set-files').addEventListener('change', (e) => addFiles([...e.target.files]));
  $('set-clear').addEventListener('click', async () => {
    await app.call('setClear', {});
    items = []; asIs.clear();
    renderStrip(null); $('set-report').hidden = true; refreshEnabled();
    app.say('The set is empty.');
  });
  function drawScatter(rep) {
    const c = $('set-scatter');
    const g = c.getContext('2d');
    const w = c.width, h = c.height;
    g.clearRect(0, 0, w, h); g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    const R = 45;
    const X = (a) => w / 2 + (a / R) * (w / 2 - 12), Y = (b) => h / 2 - (b / R) * (h / 2 - 12);
    g.strokeStyle = '#b7c6cf'; g.lineWidth = 1; g.setLineDash([]);
    g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.stroke();
    g.fillStyle = '#4a5d68'; g.font = '11px sans-serif';
    g.fillText('green  <  a*  >  red', 6, h / 2 - 4); g.fillText('blue < b* > yellow', w / 2 + 4, 12);
    rep.before.perImage.forEach((d) => { g.beginPath(); g.arc(X(d.descriptor[1]), Y(d.descriptor[2]), 5, 0, Math.PI * 2); g.strokeStyle = '#6b7a84'; g.lineWidth = 2; g.stroke(); });
    rep.after.perImage.forEach((d) => { g.beginPath(); g.arc(X(d.descriptor[1]), Y(d.descriptor[2]), 4, 0, Math.PI * 2); g.fillStyle = d.outlier ? '#b00020' : '#05607a'; g.fill(); if (d.outlier) { g.strokeStyle = '#000'; g.lineWidth = 1.5; g.stroke(); } });
    c.setAttribute('aria-label', `Colour of each photo in green-red and blue-yellow axes. Hollow grey circles are before and filled circles are after. Spread before ${rep.before.spread.toFixed(1)}, after ${rep.after.spread.toFixed(1)}.`);
  }
  function showReport(rep, mode) {
    $('set-report').hidden = false;
    const out = rep.after.perImage.filter((x) => x.outlier).length;
    $('set-summary').textContent = `Colour spread across ${rep.after.n} photos (mean pairwise CIEDE2000 of the median colour): ${rep.before.spread.toFixed(2)} before, ${rep.after.spread.toFixed(2)} after (${Math.round(rep.ratio * 100)} % of the original spread). ${out} outlier${out === 1 ? '' : 's'} flagged after the look (${mode === 'adaptive' ? 'same target' : 'same parameters'}).`;
    const head = $('set-table').querySelector('thead'); head.textContent = '';
    const hr = document.createElement('tr');
    for (const t of ['Photo', 'Distance before', 'Distance after', 'Outlier']) { const th = document.createElement('th'); th.scope = 'col'; th.textContent = t; hr.append(th); }
    head.append(hr);
    const body = $('set-table').querySelector('tbody'); body.textContent = '';
    rep.after.perImage.forEach((d, i) => {
      const tr = document.createElement('tr');
      const th = document.createElement('th'); th.scope = 'row'; th.textContent = d.name; tr.append(th);
      for (const v of [rep.before.perImage[i].distance.toFixed(2), d.distance.toFixed(2), d.outlier ? 'yes' : 'no']) { const td = document.createElement('td'); td.textContent = v; tr.append(td); }
      body.append(tr);
    });
    $('set-note').textContent = rep.note + ' An outlier is a photo whose distance from the set median is above the median distance plus two median absolute deviations.';
    drawScatter(rep);
  }
  $('set-apply').addEventListener('click', async () => {
    if (!loadedLook || !items.length || busy) return;
    app.clearError();
    busy = true; refreshEnabled();
    const mode = $('set-mode').value;
    try {
      if (mode === 'adaptive' && !loadedLook.target) throw new Error('This look has no target statistics, so "same target" is not possible. Use "same parameters", or save the look again from a photo.');
      const r = await app.call('setApply', { look: loadedLook, mode, asIs: [...asIs] }, [], (done, total) => app.say(`Fitting the look: photo ${done} of ${total}.`));
      items.forEach((it, i) => { it.after = imageData(r.thumbs[i]); it.state = r.states[i]; });
      renderStrip(r.consistency);
      showReport(r.consistency, r.mode);
      app.say(`Look applied to ${items.length} photos in ${Math.round(r.ms / 100) / 10} s. The consistency report is below the strip.`);
    } catch (e) { app.fail(e); } finally { busy = false; refreshEnabled(); }
  });
  app.on('loaded', refreshEnabled);
  app.on('state', refreshEnabled);
  refreshEnabled();
}
