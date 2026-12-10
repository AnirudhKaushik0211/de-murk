// Landing (M11, docs/DECISIONS.md M11-01). The page opens on a sample photo with the phrase box in front and three one-click examples:
// "Less green water" (the phrase box, fixed filters, no download), "Select the orange sponge" (Regions download) and "Remove the diver" (Regions and object-removal downloads).
// The owner's brief asked for "Select the fish"; no tried public-domain sample gave a usable fish mask together with a diver small enough for one fill, so the first example
// selects the orange sponges instead (docs/DECISIONS.md M11-02). Regions (CLIPSeg) is asked for "orange sponge" and "scuba diver"; the result text says which words were used.
// Nothing here adds a capability. An example that needs a download goes through the existing consent dialog (app.models.require, view-models.mjs), which shows the
// size and downloads nothing until the user agrees. "Remove the diver" ends in the existing confirmation for generative fills before any pixel is made up.
// The open or closed state of the Adjust and Advanced panels is kept in this browser's localStorage under two keys (no photo, no text).
import { mbText } from '../models/manager.mjs';

const EXAMPLES = {
  green: { id: 'try-green', ids: [], hint: 'Runs now. No download.' },
  sponge: { id: 'try-sponge', ids: ['regions'], prompt: 'orange sponge' },
  diver: { id: 'try-diver', ids: ['regions', 'lama'], prompt: 'scuba diver' },
};

export function initLanding(app) {
  const $ = app.$;
  let running = false;
  let pendingFill = false; // "Remove the diver" is waiting for the user to confirm, or the fill is running

  // ---------- Adjust and Advanced: closed by default, remembered ----------
  for (const d of document.querySelectorAll('details[data-remember]')) {
    const key = d.dataset.remember;
    try { d.open = localStorage.getItem(key) === '1'; } catch (e) { /* storage blocked: stay closed */ }
    d.addEventListener('toggle', () => { try { localStorage.setItem(key, d.open ? '1' : '0'); } catch (e) { /* ignore */ } });
  }

  // ---------- buttons and hints ----------
  const button = (k) => $(EXAMPLES[k].id);
  function enable() {
    for (const k of Object.keys(EXAMPLES)) button(k).disabled = !app.hasImage || running;
  }
  async function refreshHints() {
    for (const k of Object.keys(EXAMPLES)) {
      const ex = EXAMPLES[k];
      const hint = $(`${ex.id}-hint`);
      if (!ex.ids.length) { hint.textContent = ex.hint; continue; }
      try {
        const n = await app.models.sizeFor(ex.ids);
        hint.textContent = n === 0 ? 'Downloaded. Runs on this device.' : `Asks first, then downloads ${mbText(n)} once.`;
      } catch (e) { hint.textContent = 'Needs an optional download (asks first).'; }
    }
  }
  if (app.models) app.models.onChange(() => { refreshHints(); });
  refreshHints();
  app.on('loaded', () => { enable(); });
  enable();

  // ---------- result strip ----------
  function showResult(title, lines, withReport) {
    const host = $('try-result');
    host.textContent = '';
    host.hidden = false;
    const h = document.createElement('p'); const b = document.createElement('strong'); b.textContent = title; h.append(b); host.append(h);
    for (const l of lines) { const p = document.createElement('p'); p.textContent = l; host.append(p); }
    if (withReport) {
      const items = [...$('report-params').querySelectorAll('li')].map((li) => li.textContent);
      const p = document.createElement('p'); p.textContent = 'What changed (from the change report):'; host.append(p);
      const ul = document.createElement('ul');
      for (const t of items.length ? items : ['No settings were changed from the original.']) { const li = document.createElement('li'); li.textContent = t; ul.append(li); }
      host.append(ul);
      const g = $('report-generated').textContent;
      if (g) { const q = document.createElement('p'); q.textContent = g; host.append(q); }
      const jump = document.createElement('button');
      jump.type = 'button'; jump.className = 'secondary'; jump.textContent = 'Show the full change report';
      jump.addEventListener('click', () => { const h2 = $('h-report'); h2.tabIndex = -1; h2.scrollIntoView(); h2.focus(); });
      host.append(jump);
    }
  }
  async function reportThen(title, lines) {
    if (app.report) await app.report.refresh();
    showResult(title, lines, !!app.report);
  }

  // ---------- consent ----------
  async function need(ids) {
    if (!app.models || !app.models.require) { showResult('Not available', ['The list of downloads could not be read, so this example cannot run. Nothing was changed.'], false); return false; }
    const ok = await app.models.require(ids);
    if (!ok) { showResult('Nothing was downloaded', ['The example did not run, and nothing in the photo was changed. You can choose it again at any time.'], false); app.say('Nothing was downloaded.'); }
    return ok;
  }

  async function run(fn) {
    if (!app.hasImage || running) return;
    running = true; enable(); app.clearError();
    try { await fn(); } catch (e) { app.fail(e); } finally { running = false; enable(); }
  }

  // ---------- the three examples ----------
  button('green').addEventListener('click', () => run(async () => {
    $('phrase').value = 'less green';
    await app.phrase.submit('less green');
    const sample = app.orig && app.orig.name === 'diver-on-reef.jpg';
    await reportThen('Less green water', [
      'The phrase "less green" was read by the phrase box (the Standard matcher if you installed it, otherwise the fixed phrases) and moved the fixed colour filters for the whole photo.',
      sample ? 'The water in this sample is blue-green, so the cast moves towards blue. The report lists exactly what moved.' : 'The report lists exactly what moved.',
    ]);
  }));

  button('sponge').addEventListener('click', () => run(async () => {
    if (!(await need(EXAMPLES.sponge.ids))) return;
    const mk = await app.standard.proposeMask(EXAMPLES.sponge.prompt);
    if (!mk || !mk.coverage) { showResult('Select the orange sponge', [`Regions was asked for "${EXAMPLES.sponge.prompt}" and found nothing on this photo. Nothing was changed. You can draw a mask in Advanced.`], false); return; }
    await reportThen('Select the orange sponge', [
      `The on-device Regions model was asked for "${EXAMPLES.sponge.prompt}" and proposed a rough mask named "${mk.label}" covering ${Math.round(mk.coverage * 100)} % of the photo. It is shown on the preview and is waiting for you: nothing in the photo has changed, and it is rough, so check it first.`,
      'Open Advanced to correct the mask with the brush, then add a region edit to use it.',
    ]);
    app.say(`A rough mask for "${mk.label}" covers ${Math.round(mk.coverage * 100)} % of the photo. No pixels were changed.`);
  }));

  button('diver').addEventListener('click', () => run(async () => {
    if (!(await need(EXAMPLES.diver.ids))) return;
    const mk = await app.standard.proposeMask(EXAMPLES.diver.prompt);
    if (!mk || !mk.coverage) { showResult('Remove the diver', [`Regions was asked for "${EXAMPLES.diver.prompt}" and found nothing on this photo. Draw a mask in Advanced, then use Remove and fill in Object removal. Nothing was changed.`], false); return; }
    await app.generative.open(null); // the mode lists the proposed mask (it is the selected one)
    $('gen-mask').value = mk.id;
    $('gen-mask').dispatchEvent(new Event('change'));
    if ($('gen-run').disabled) { showResult('Remove the diver', ['Object removal is not ready. Nothing was changed.'], false); return; }
    pendingFill = true;
    showResult('Remove the diver', [`Regions was asked for "${EXAMPLES.diver.prompt}" and proposed a rough mask named "${mk.label}" covering ${Math.round(mk.coverage * 100)} % of the photo. Object removal makes up new pixels, so it asks you to confirm first. Nothing is changed until you confirm.`], false);
    $('gen-run').click(); // opens the existing confirmation dialog for generative fills
  }));

  const gd = $('gen-dialog');
  gd.addEventListener('close', () => {
    if (pendingFill && gd.returnValue !== 'ok') { pendingFill = false; showResult('Remove the diver', ['Cancelled. Nothing in the photo was changed.'], false); }
  });
  app.on('generated', async () => {
    if (!pendingFill) return;
    pendingFill = false;
    await reportThen('Remove the diver', [
      'Object removal made up new pixels where the diver was. The new area is hatched on the preview and listed below. They are plausible, not true. "Undo all generated fills" in Object removal brings the photo back.',
    ]);
  });
}
