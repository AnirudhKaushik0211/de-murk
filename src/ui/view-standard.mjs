// Standard features on the page (M8): the depth switch for the water estimate (FR-33, AC-21), text-prompted masks (FR-32, AC-20) and the request
// matcher used by the phrase box (FR-31, AC-19). Each control appears only when its download is installed. The models return a depth map, mask logits
// or vectors; the fixed filters in the pipeline worker make every pixel change (design 10).
import { buildIndex, exemplarList, matchRequest, embedEach, MATCHER_THRESHOLDS } from '../lang/matcher.mjs';
import { logitsToMask, thresholdMask } from '../ai/preprocess.mjs';
import { cloneState } from '../core/schema.mjs';
const EXEMPLARS_URL = new URL('../lang/exemplars.json', import.meta.url);
const MATCHER_TIMEOUT_MS = 30000;
export function initStandard(app) {
  const $ = app.$;
  const m = app.models;
  let depthFor = null; // the photo the pipeline worker holds a depth fit for (by load counter)
  let loadCount = 0;
  let index = null, indexP = null, matcherFailed = false;
  const S = {
    matcherOn: () => m && m.has('matcher') && $('use-matcher').checked && !matcherFailed,
    regionsOn: () => m && m.has('regions'),
    textMasksForWater: () => S.regionsOn() && $('use-text-masks').checked,
  };
  app.standard = S;
  S.refresh = () => showControls();
  function showControls() {
    $('matcher-row').hidden = !(m && m.has('matcher'));
    $('depth-row').hidden = !(m && m.has('depth'));
    $('subject-row').hidden = !S.regionsOn();
    $('use-depth').disabled = !app.hasImage;
    for (const id of ['subject-name', 'subject-find']) $(id).disabled = !app.hasImage;
    $('phrase-note').dataset.level = S.matcherOn() ? 'standard' : 'lite';
    if (S.matcherOn()) $('phrase-note').textContent = 'Standard matcher on: loose wording is matched to the same fixed list of edits. When it is not sure, it asks you and changes nothing. It cannot remove or add things.';
  }
  if (m) m.onChange(showControls);
  // ---------- matcher ----------
  async function ensureIndex() {
    if (index) return index;
    if (!indexP) indexP = (async () => {
      const t0 = performance.now();
      const ex = (await (await fetch(EXEMPLARS_URL)).json()).exemplars;
      const list = exemplarList(ex);
      await m.clients.loadMatcher(MATCHER_TIMEOUT_MS);
      const vecs = await embedEach((t) => m.clients.embed(t, MATCHER_TIMEOUT_MS), list.map((x) => x.text));
      const dim = vecs[0].length;
      const flat = new Float32Array(list.length * dim);
      vecs.forEach((v, i) => flat.set(v, i * dim));
      index = buildIndex(ex, flat, dim);
      app.diagnostics.matcherReadyMs = performance.now() - t0;
      return index;
    })();
    try { return await indexP; } catch (e) { indexP = null; throw e; }
  }
  // Returns the same shape as rules.parseRequest, or null when the matcher could not run (the caller falls back to the rules, and says so once).
  S.match = async (text, ctx) => {
    try {
      const idx = await ensureIndex();
      const t0 = performance.now();
      const r = await matchRequest(text, { embed: (t) => m.clients.embed(t, MATCHER_TIMEOUT_MS), index: idx, thresholds: MATCHER_THRESHOLDS, maskLabels: ctx.maskLabels || [], regions: S.regionsOn() });
      app.diagnostics.lastMatch = { text, ms: performance.now() - t0, trace: r.trace, plan: r.plan || null };
      return r;
    } catch (e) {
      matcherFailed = true;
      showControls();
      app.say('The Standard matcher could not start, so the fixed phrases are used instead.');
      return null;
    }
  };
  app.diagnostics.matchText = async (text) => { const r = await S.match(text, {}); return r ? { ok: r.ok, plan: r.plan, trace: r.trace } : null; };
  $('use-matcher').addEventListener('change', showControls);
  // ---------- depth ----------
  async function ensureDepth() {
    if (depthFor === loadCount) return app.diagnostics.lastDepth;
    app.say('Estimating distance in the photo on this device (about 3 s)...');
    const t0 = performance.now();
    const d = await m.clients.depth(app.orig.imageData);
    const t1 = performance.now();
    const copy = d.data.slice();
    const fit = await app.call('setDepth', { width: d.width, height: d.height, buffer: copy.buffer }, [copy.buffer]);
    depthFor = loadCount;
    app.diagnostics.lastDepth = { ...fit, modelMs: d.ms, totalMs: performance.now() - t0, inferMs: t1 - t0, width: d.width, height: d.height };
    return app.diagnostics.lastDepth;
  }
  $('use-depth').addEventListener('change', async () => {
    const on = $('use-depth').checked;
    try {
      let info = null;
      if (on) info = await ensureDepth();
      const next = cloneState(app.history.state);
      next.use_depth = on;
      app.setState(next);
      if (on) {
        $('depth-info').textContent = info.text;
        app.say(info.used ? 'Depth is used for the haze removal. Undo or untick to go back to the estimate without depth.' : 'Depth was checked but not used for this photo; the estimate without depth stays in place.');
      } else { $('depth-info').textContent = 'Depth is off. The estimate without depth is used.'; app.say('Depth switched off.'); }
    } catch (e) { $('use-depth').checked = false; app.fail(e); }
  });
  app.on('state', () => { if (app.hasImage) $('use-depth').checked = !!app.history.state.use_depth; });
  // ---------- text-prompted masks ----------
  // Proposes a mask for a named subject. The mask is pending: no region edit uses it until the user accepts it (design 11.4).
  S.proposeMask = async (phrase) => {
    const label = String(phrase).toLowerCase().replace(/[^\p{L}\p{N} \-]+/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^(the|a|an) /, '').slice(0, 40).trim() || 'subject';
    app.say(`Looking for "${label}" in the photo on this device (about 2 s, longer the first time)...`);
    const t0 = performance.now();
    const img = app.orig.imageData;
    const r = await m.clients.segment(img, [label]);
    const soft = logitsToMask(r.logits.subarray(0, r.side * r.side), r.side, r.side, img.width, img.height);
    const { data, coverage } = thresholdMask(soft, 0.5);
    app.diagnostics.lastSegment = { label, ms: r.ms, totalMs: performance.now() - t0, coverage, loadMs: r.loadMs };
    return app.masks.propose(label, data, coverage);
  };
  $('subject-find').addEventListener('click', async () => {
    try {
      const mk = await S.proposeMask($('subject-name').value);
      if (mk) app.say(`Proposed a rough mask for "${mk.label}" covering ${Math.round(mk.coverage * 100)} % of the photo. Check it on the preview, correct it with the tools, then add a region edit.`);
    } catch (e) { app.fail(e); }
  });
  app.on('loaded', () => { loadCount++; $('use-depth').checked = false; $('depth-info').textContent = ''; showControls(); });
  showControls();
}
