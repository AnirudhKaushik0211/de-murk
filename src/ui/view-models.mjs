// Models panel (M8; design 12, FR-30, AC-18). Lists the optional Standard downloads from src/models/manifest.json with exact sizes (MB = 10^6 bytes),
// licence, purpose, time and memory notes; nothing is requested until the user confirms the consent dialog. Progress is announced politely every 2 s;
// a download can be cancelled and resumes later from its verified chunks. "Remove downloaded models" deletes only this app's caches.
import { createManager, mbText } from '../models/manager.mjs';
import { createModelClients } from './model-clients.mjs';
import { createLlmClient } from '../ai/llm-client.mjs';
import { probeWide, LLM_BUILDS } from '../ai/capability.mjs';
const MANIFEST_URL = new URL('../models/manifest.json', import.meta.url);
const APP_URL = new URL('../../', import.meta.url);
const STATE_TEXT = { installed: 'Downloaded. Works without the network.', partial: 'Partly downloaded. Choose it and Download to finish.', absent: 'Not downloaded.' };
export async function initModels(app) {
  const $ = app.$;
  const listeners = [];
  const installed = new Set();
  let manager = null, manifest = null, busy = null, llmEntry = null, llmClient = null, probe = null;
  const clients = createModelClients({ diagnostics: app.diagnostics, onFeatureOff: (f) => { app.fail(new Error(`Not enough memory for this on-device model on this device. ${f === 'matcher' ? 'The fixed phrases are used instead.' : 'The feature is off for this session.'}`)); emit(); } });
  const emit = () => { for (const fn of listeners) fn(); };
  // M9: the language model (WebGPU engine in a worker) and the object-removal model (LaMa in a worker) have clients of their own.
  // The language-model entry is the build that fits the device (design 11.3).
  app.models = {
    clients,
    has: (id) => (id === 'llm' ? !!llmEntry && installed.has(llmEntry.id) && !!llmClient && !llmClient.isOff : installed.has(id) && !clients.isOff(id === 'regions' ? 'regions' : id) && !(id === 'lama' && app.fill && app.fill.isOff)),
    onChange: (fn) => listeners.push(fn),
    get manager() { return manager; },
    get llm() { return llmClient; },
    get probe() { return probe; },
  };
  try {
    manifest = await (await fetch(MANIFEST_URL)).json();
  } catch (e) { $('model-total').textContent = 'The list of downloads could not be read. Lite works as before.'; return; }
  manager = createManager({ manifest, modelsUrl: new URL(manifest.modelsBase, APP_URL).href, appUrl: APP_URL.href });
  // M10: the language model left the product (docs/DECISIONS.md M10-02); the WebGPU probe only runs if a manifest still lists it.
  probe = manifest.models.some((m) => m.id.startsWith('llm-')) ? await probeWide() : { webgpu: false, f16: false, build: null, reason: 'No language model is offered.' };
  llmEntry = manifest.models.find((m) => m.id === LLM_BUILDS[probe.build || 'f16']) || null;
  if (llmEntry) llmClient = createLlmClient({ modelsUrl: manager.modelsUrl, entry: llmEntry, diagnostics: app.diagnostics, onOff: () => { app.fail(new Error('Not enough memory for the on-device language model on this device. The feature is off for this session.')); emit(); } });
  // rows: the runtimes are not rows, and only the language-model build that fits this device is listed
  const offered = manifest.models.filter((m) => !m.id.startsWith('runtime') && !(m.id.startsWith('llm-') && m !== llmEntry)).sort((a, b) => a.order - b.order);
  const runtime = manifest.models.find((m) => m.id === 'runtime');
  const bytesOf = (m) => m.files.reduce((s, f) => s + f.size, 0);
  const rows = new Map();
  // ---------- rows ----------
 for (const m of offered) {
    const ul = $(m.level === 'wide' ? 'model-rows-wide' : 'model-rows');
    const li = document.createElement('li');
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox'; box.id = `model-${m.id}`;
    if (m.id.startsWith('llm-') && !probe.webgpu) box.disabled = true; // nothing is offered for download on a device that cannot run it
    label.append(box, document.createTextNode(` ${m.name}: ${mbText(bytesOf(m))}`));
    const what = document.createElement('p'); what.textContent = m.enables;
    const cost = document.createElement('p'); cost.textContent = `Speed: ${m.time}. Memory: ${m.memory}.`; if (/large|slow/.test(m.time + m.memory)) cost.className = 'warn';
    const lic = document.createElement('p'); lic.textContent = `Licence: ${m.licence}. Source: ${m.source} (revision ${m.revision.slice(0, 10)}), file ${m.variant}, served from this site.`;
    const st = document.createElement('p'); st.className = 'state'; st.textContent = 'Checking...';
    li.append(label, what, cost, lic, st);
    ul.append(li);
    rows.set(m.id, { box, st });
    box.addEventListener('change', updateTotal);
  }
  $('model-data-note').textContent = `Data use: Lite downloads nothing beyond this page. Each part above is fetched once from this same site and kept in this browser until you remove it. The first part you choose also fetches the on-device runtime (${mbText(bytesOf(runtime))}, once). Your photos are never uploaded. On a metered connection this uses data.`;
  const selected = () => offered.filter((m) => rows.get(m.id).box.checked).map((m) => m.id);
  async function updateTotal() {
    const ids = selected();
    const p = await manager.planFor(ids);
    const n = p.downloadBytes;
    $('model-download').textContent = `Download ${mbText(n)}`;
    $('model-download').disabled = busy !== null || !ids.length || n === 0;
    $('model-total').textContent = ids.length ? `Selected: ${p.rows.map((r) => `${r.id === 'runtime' ? 'runtime' : r.name} ${mbText(r.bytes)}${r.installed ? ' (already here)' : ''}`).join(', ')}. To download now: ${mbText(n)}.` : 'Choose one or more parts to see the download size.';
  }
  async function refreshStates() {
    installed.clear();
    for (const m of offered) {
      const s = await manager.status(m.id);
      if (s === 'installed') installed.add(m.id);
      rows.get(m.id).st.textContent = STATE_TEXT[s];
    }
    $('model-remove').disabled = busy !== null;
    await updateTotal();
    emit();
  }
  // ---------- consent and download ----------
  const dlg = $('consent-dialog');
  async function askConsent() {
    const ids = selected();
    const p = await manager.planFor(ids);
    const n = p.downloadBytes;
    $('consent-title').textContent = `Download ${mbText(n)}?`;
    $('consent-text').textContent = `This downloads ${mbText(n)} from this same site and stores it in this browser. Your photos are never uploaded. On a metered connection this uses data.`;
    const list = $('consent-list');
    list.textContent = '';
    for (const r of p.rows) {
      if (r.installed) continue;
      const li = document.createElement('li');
      li.textContent = `${r.name}: ${mbText(r.missingBytes)}. ${r.enables} Licence: ${r.licence}.${r.time ? ` Speed: ${r.time}.` : ''}${r.memory ? ` Memory: ${r.memory}.` : ''}`;
      list.append(li);
    }
    $('consent-warn').textContent = 'Only one large model runs at a time. On a device with little memory a model can fail to start; the rest of the page keeps working.';
    $('consent-ok').textContent = `Download ${mbText(n)}`;
    dlg.returnValue = '';
    dlg.showModal();
    $('consent-no').focus();
  }
  // M11: the landing examples ask for a download through this same dialog. settle() answers the waiting example; closing the dialog any other way (Cancel, Escape) answers no.
  let waiting = null;
  const settle = (ok) => { if (waiting) { const w = waiting; waiting = null; w(ok); } };
  dlg.addEventListener('close', () => { if (dlg.returnValue !== 'ok') settle(false); });
  $('consent-no').addEventListener('click', () => { dlg.close('cancel'); app.say('Nothing was downloaded.'); $('model-download').focus(); });
  $('consent-ok').addEventListener('click', () => { const ids = selected(); dlg.close('ok'); download(ids).then(() => settle(ids.every((id) => installed.has(id)))); });
  $('model-download').addEventListener('click', () => askConsent().catch((e) => app.fail(e)));
  // M11: for the landing examples. Resolves true when every listed part is installed (asking first if not), false when the user declines or the download fails.
  app.models.sizeFor = async (ids) => (await manager.planFor(ids)).downloadBytes;
  app.models.require = async (ids) => {
    if (ids.every((id) => installed.has(id))) return true;
    if (busy || waiting) { app.say('A download is already running.'); return false; }
    for (const m of offered) rows.get(m.id).box.checked = ids.includes(m.id);
    await updateTotal();
    const answer = new Promise((resolve) => { waiting = resolve; });
    await askConsent();
    return answer;
  };
  async function download(ids) {
    const ac = new AbortController();
    busy = ac;
    $('model-cancel').hidden = false; $('model-cancel').disabled = false;
    $('model-download').disabled = true; $('model-remove').disabled = true;
    let lastSay = 0;
    const t0 = performance.now();
    try {
      const r = await manager.install(ids, {
        consent: true, signal: ac.signal,
        onProgress: (p) => {
          const now = performance.now();
          if (now - lastSay < 2000 && p.percent < 100) return;
          lastSay = now;
          const eta = p.etaSeconds !== null && Number.isFinite(p.etaSeconds) ? `, about ${Math.max(1, Math.round(p.etaSeconds))} s left` : '';
          $('model-progress').textContent = `Downloading: ${mbText(p.doneBytes)} of ${mbText(p.totalBytes)} (${Math.floor(p.percent)} %)${eta}.${p.resumedChunks ? ` Resumed: ${p.resumedChunks} verified chunks were kept from before.` : ''}`;
        },
      });
      app.diagnostics.lastInstall = { ids, ms: performance.now() - t0, resumedChunks: r.resumedChunks, rangeSupported: r.rangeSupported };
      $('model-progress').textContent = `Done. Downloaded and checked${r.resumedChunks ? ` (${r.resumedChunks} chunks were kept from an earlier attempt)` : ''}. These parts now work without the network.`;
      app.say('Download finished. The new features are ready.');
    } catch (e) {
      $('model-progress').textContent = e.code === 'E_CANCELLED' ? 'Download cancelled. The checked chunks are kept, so Download continues where it stopped.' : e.message;
      if (e.code !== 'E_CANCELLED') app.fail(e); else app.say('Download cancelled.');
    } finally {
      busy = null;
      $('model-cancel').hidden = true;
      await refreshStates();
    }
  }
  $('model-cancel').addEventListener('click', () => { if (busy) busy.abort(); });
  // Hooks for the evaluation runner and the browser checks (they drive the page over the debugging protocol). The consent dialog itself is checked
  // separately by scripts/smoke-m8.mjs; this path is the same manager call the dialog's OK button makes.
  app.diagnostics.installModels = async (ids) => { const t0 = performance.now(); const r = await manager.install(ids, { consent: true }); await refreshStates(); return { ...r, ms: performance.now() - t0 }; };
  app.diagnostics.llmBuild = () => ({ probe, entry: llmEntry ? llmEntry.id : null, info: llmClient ? llmClient.info : null });
  // ---------- removal ----------
  const rd = $('remove-dialog');
  $('model-remove').addEventListener('click', () => { rd.showModal(); $('remove-no').focus(); });
  $('remove-no').addEventListener('click', () => { rd.close(); $('model-remove').focus(); });
  $('remove-ok').addEventListener('click', async () => {
    rd.close();
    try {
      clients.stopAll();
      if (app.fill) app.fill.cancel();
      if (llmClient) await llmClient.unload();
      const r = await manager.remove();
      app.diagnostics.lastRemove = r;
      $('model-progress').textContent = `Removed. ${r.caches.length ? `Deleted: ${r.caches.join(', ')}.` : 'Nothing was stored.'}`;
      app.say('The downloaded models were removed. Lite works as before.');
    } catch (e) { app.fail(e); }
    await refreshStates();
  });
  await refreshStates();
}
