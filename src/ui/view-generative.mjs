// Generative mode, object removal (WIDE, M9; design 5 step 6, 10, 17; FR-41, FR-50, FR-52, AC-23). This is the one place where a model's output becomes pixels,
// so the mode is separate and labelled: it is off until the user opens it, "Remove and fill" asks for a confirmation that says new pixels are made up, the
// generated area is hatched on the preview, the change report lists it with its area, the exported file name ends in -generative, and "Show original" and
// "Undo all generated fills" bring the photo back. The only file allowed to import generative/ is this one (scripts/check-imports.mjs).
// Flow: the pipeline worker cuts a 512 x 512 square around the mask (pipeline/inpaint-geom.mjs) -> the object-removal worker fills it -> the pipeline worker blends
// the answer into the full-size photo inside the mask and marks every changed pixel in the provenance map.
import { UweError } from '../core/errors.mjs';
import { createFillClient } from '../generative/client.mjs';
import { MAX_MASK_FRACTION } from '../pipeline/inpaint-geom.mjs';
const NAME_AFTER_VERB = /\b(?:remove|erase|delete|take out|get rid of|cut out)\s+(?:the\s+|a\s+|an\s+)?([a-z]+(?:\s[a-z]+)?)\b/;
export function initGenerative(app) {
  const $ = app.$;
  const m = app.models;
  let open = false, busy = false, hatch = null, hatchKey = '';
  const fill = createFillClient({ diagnostics: app.diagnostics });
  app.fill = fill;
  const G = { isOpen: () => open, available: () => !!m && m.has('lama') };
  app.generative = G;
  const hasPixels = () => app.generatedFraction > 0;
  function show() {
    const avail = G.available();
    $('generative-panel').hidden = !avail;
    $('gen-enter').disabled = !app.hasImage || busy;
    $('gen-body').hidden = !(avail && open);
    $('gen-enter').hidden = open;
    refreshMasks();
    $('gen-run').disabled = !app.hasImage || busy || !$('gen-mask').value;
    $('gen-reset').disabled = busy || !hasPixels();
  }
  function refreshMasks() {
    const sel = $('gen-mask');
    const keep = sel.value;
    const list = app.masks ? app.masks.list() : [];
    sel.textContent = '';
    if (!list.length) { const o = document.createElement('option'); o.value = ''; o.textContent = 'No masks yet: draw one in Regions and masks'; sel.append(o); }
    for (const x of list) { const o = document.createElement('option'); o.value = x.id; o.textContent = x.label; sel.append(o); }
    sel.disabled = !list.length || busy;
    const want = keep && list.some((x) => x.id === keep) ? keep : (app.masks && app.masks.selectedId()) || (list.length ? list[list.length - 1].id : '');
    if (want) sel.value = want;
  }
  if (m) m.onChange(show);
  app.on('loaded', () => { open = false; busy = false; hatch = null; hatchKey = ''; show(); });
  app.on('state', show);
  $('gen-mask').addEventListener('focus', show); // masks made since the mode opened appear in the list
  $('gen-mask').addEventListener('change', show);
  // Opens the mode. text (optional): the request that led here ("remove the diver"); with the Regions download a named subject gets a proposed mask.
  G.open = async (text) => {
    if (!G.available()) { app.say('Object removal is not downloaded. Choose it in the Models panel first.'); return; }
    open = true; show();
    $('gen-enter').focus();
    let said = 'Generative mode is open. Mark the object you want removed in Regions and masks, choose that mask here, then choose Remove and fill.';
    const name = text && NAME_AFTER_VERB.exec(String(text).toLowerCase());
    if (name && app.standard && app.standard.regionsOn() && app.hasImage) {
      try { const mk = await app.standard.proposeMask(name[1]); if (mk) { refreshMasks(); $('gen-mask').value = mk.id; show(); said = `Generative mode is open. A rough mask for "${mk.label}" covers ${Math.round(mk.coverage * 100)} % of the photo. Check it in Regions and masks, then choose Remove and fill.`; } } catch (e) { /* the user can still draw a mask */ }
    }
    app.say(said);
    $('gen-mask').focus();
  };
  $('gen-enter').addEventListener('click', () => G.open(null));
  $('gen-exit').addEventListener('click', () => { open = false; show(); app.say('Back in deterministic mode. Generated fills stay until you undo them; every other edit is made by the fixed filters.'); $('gen-enter').focus(); });
  // ---- confirmation (AC-23: unreachable without it) ----
  const dlg = $('gen-dialog');
  $('gen-run').addEventListener('click', () => {
    if (!$('gen-mask').value) return;
    const label = $('gen-mask').selectedOptions[0] ? $('gen-mask').selectedOptions[0].textContent : 'the mask';
    $('gen-dialog-text').textContent = `This makes up new pixels inside "${label}". They are plausible, not true. It runs on this device and takes about 30 s. The new area is hatched on the preview and listed in the change report, the exported file name ends in -generative, and Show original or Undo all generated fills brings the photo back. Nothing is uploaded.`;
    dlg.returnValue = '';
    dlg.showModal();
    $('gen-no').focus();
  });
  $('gen-no').addEventListener('click', () => { dlg.close('cancel'); $('gen-run').focus(); app.say('Nothing was changed.'); });
  $('gen-ok').addEventListener('click', () => { dlg.close('ok'); run().catch((e) => app.fail(e)); });
  $('gen-cancel').addEventListener('click', () => { fill.cancel(); });
  // ---- the fill ----
  async function run() {
    const id = $('gen-mask').value;
    if (!id || busy || !app.hasImage) return;
    busy = true; app.clearError();
    $('gen-cancel').hidden = false; show();
    const t0 = performance.now();
    try {
      app.say('Preparing the area...');
      await app.masks.sync(id);
      const prep = await app.call('genPrepare', { maskId: id });
      app.say(`Filling the area on this device (about 30 s${fill.info.fills ? '' : ', longer the first time while the model loads'}). You can cancel.`);
      const r = await fill.fill(prep.rgb, prep.mask);
      const done = await app.call('genApply', { maskId: id, win: prep.win, rgb: r.rgb, mask: prep.mask }, [r.rgb.buffer, prep.mask.buffer]);
      app.setWorking({ width: done.proxyWidth, height: done.proxyHeight, buffer: done.buffer }, { fraction: done.generatedFraction, regions: done.regions, provenance: new Uint8Array(done.provenance) });
      app.diagnostics.lastFill = { ms: r.ms, loadMs: r.loadMs, totalMs: performance.now() - t0, coverage: prep.coverage, win: prep.win, generatedFraction: done.generatedFraction, regions: done.regions };
      $('gen-info').textContent = `Done in ${Math.round((performance.now() - t0) / 1000)} s. ${(done.generatedFraction * 100).toFixed(1)} % of the photo is now generated and hatched on the preview. Show original brings back the photo as opened.`;
      app.say('The fill is done. The new area is hatched on the preview.');
      app.emit('generated', { fraction: done.generatedFraction });
    } catch (e) {
      if (e && e.code === 'E_CANCELLED') { $('gen-info').textContent = 'Cancelled. Nothing was changed.'; app.say('Cancelled. Nothing was changed.'); }
      else { $('gen-info').textContent = ''; app.fail(e instanceof UweError || (e && e.code) ? e : new Error('The fill could not be made. Your photo is unchanged.')); }
    } finally { busy = false; $('gen-cancel').hidden = true; show(); }
  }
  $('gen-reset').addEventListener('click', async () => {
    try {
      const r = await app.call('genReset', {});
      app.setWorking({ width: r.proxyWidth, height: r.proxyHeight, buffer: r.buffer }, null);
      $('gen-info').textContent = 'All generated fills were undone. The photo is back to the pixels it had when opened.';
      app.say('All generated fills were undone.');
      show();
    } catch (e) { app.fail(e); }
  });
  // ---- hatched preview of the generated area (AC-23) ----
  app.on('draw', (ctx) => {
    const g = app.generated;
    if (!g || !g.provenance) return;
    const mode = document.querySelector('input[name="view"]:checked').value;
    if (mode === 'original' || app.holding) return;
    const { width: w, height: h } = ctx.canvas;
    if (g.width !== w || g.height !== h) return;
    const key = `${w}x${h}:${g.version}`;
    if (hatchKey !== key) {
      hatch = document.createElement('canvas'); hatch.width = w; hatch.height = h;
      const hc = hatch.getContext('2d');
      const img = hc.createImageData(w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!g.provenance[y * w + x]) continue;
        const o = (y * w + x) * 4, stripe = ((x + y) % 14) < 5;
        img.data[o] = stripe ? 255 : 5; img.data[o + 1] = stripe ? 255 : 96; img.data[o + 2] = stripe ? 255 : 122; img.data[o + 3] = stripe ? 150 : 70;
      }
      hc.putImageData(img, 0, 0);
      hatchKey = key;
    }
    ctx.drawImage(hatch, 0, 0);
  });
  G.maxMaskFraction = MAX_MASK_FRACTION;
  show();
}
