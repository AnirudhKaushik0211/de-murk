// Phrase box (M6, design 5 flow step 3, 7.3, 11.1, 11.4; FR-20, AC-15). The box matches simple phrases with fixed rules and moves the same sliders as the
// sliders do. It is not a language layer: it has a closed list of phrases, and anything else is refused with the nearest supported phrases.
// A request is one history entry. Region parts wait as chips until the user accepts a mask (design 11.4); nothing is applied inside a region before that.
// M8: with the Standard matcher installed and switched on, loose wording goes through lang/matcher.mjs (on-device embeddings) instead; it returns the same
// EditPlan, asks when unsure, and falls back to the fixed rules if it cannot run. With the Regions download, a named subject gets a proposed mask.
import { parseRequest } from '../lang/rules.mjs';
import { applyPlan } from '../lang/plan.mjs';
import { DEFAULT_FEATHER } from './view-masks.mjs';
export function initPhrase(app) {
  const $ = app.$;
  let heldPlan = null; // a plan that is waiting for the user's answer to a question
  const chips = []; // {phrase, ops, maskId, li}
  app.phraseNoteLite = 'Matches simple phrases with fixed rules, for example "less green", "a bit more contrast" or "brighter water". Other wording is not understood, and nothing can be removed or added to the photo.';
  $('phrase-note').textContent = app.phraseNoteLite;
  function enable() {
    for (const id of ['phrase', 'phrase-apply']) $(id).disabled = !app.hasImage;
    for (const b of document.querySelectorAll('.example')) b.disabled = !app.hasImage;
  }
  function line(parent, text, cls) { const p = document.createElement('p'); p.textContent = text; if (cls) p.className = cls; parent.append(p); return p; }
  function showResult(text, res, parsed) {
    const host = $('plan-view');
    host.textContent = '';
    line(host, `Request: "${text}"`, 'muted small');
    if (res) {
      for (const a of res.applied) line(host, `Applied: ${a}`, 'done');
      for (const n of res.notes) line(host, n);
      for (const c of res.commands) line(host, `Done: ${({ undo: 'undid the last change', redo: 'redid the change', show_original: 'showing the original', match_reference_prompt: 'choose a reference photo in the Reference match section', propose_removal: 'opened the generative mode; nothing is changed until you confirm a fill' })[c.intent] || c.intent}`, 'done');
      for (const c of res.chips) line(host, `Waiting for your choice: ${c.text}`);
    }
    if (parsed) {
      for (const u of parsed.plan.unsupported) line(host, /^cannot /.test(u.reason) ? `Not done: "${u.clause}". I ${u.reason}` : `Not done: "${u.clause}": ${u.reason}`, 'refused');
      if (parsed.plan.unsupported.length && parsed.suggestions.length) {
        line(host, 'I cannot do that at this level. I can change:');
        const row = document.createElement('div'); row.className = 'row';
        for (const s of parsed.suggestions) {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'secondary suggest'; b.textContent = s;
          b.addEventListener('click', () => { $('phrase').value = s; submit(s); });
          row.append(b);
        }
        host.append(row);
      }
      if (!res && !parsed.plan.unsupported.length && !parsed.plan.clarify) line(host, 'Nothing to apply.');
    }
  }
  function showClarify(plan) {
    const host = $('clarify');
    host.textContent = '';
    if (!plan || !plan.clarify) return;
    const p = document.createElement('p'); p.textContent = `${plan.clarify.question} Nothing is applied until you choose.`; p.className = 'done';
    host.append(p);
    const row = document.createElement('div'); row.className = 'row'; row.setAttribute('role', 'group'); row.setAttribute('aria-label', 'Choose one');
    for (const o of plan.clarify.options) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = o.label;
      b.addEventListener('click', () => {
        const next = { v: 1, ops: [...plan.ops, { intent: o.intent, amount: 'normal', target: 'global' }].slice(0, 6), clarify: null, unsupported: plan.unsupported };
        host.textContent = '';
        heldPlan = null;
        execute(next, `${o.label} (chosen)`);
      });
      row.append(b);
    }
    host.append(row);
    row.querySelector('button').focus();
  }
  function renderChips() {
    const ul = $('chips');
    ul.textContent = '';
    for (const c of chips) ul.append(c.li);
  }
  function addChip(c, mask, missing) {
    const li = document.createElement('li');
    const how = { 'heuristic-water': 'estimated, rough', clipseg: 'proposed from the name, rough', manual: 'drawn by you' }[mask && mask.source] || 'drawn by you';
    const t = document.createElement('div'); t.textContent = missing ? `${c.text}. ${missing}` : `${c.text}. Mask: ${mask.label} (${how}). Not applied yet.`;
    const row = document.createElement('div'); row.className = 'row';
    const chip = { phrase: c.phrase, ops: c.ops, maskId: mask ? mask.id : null, li };
    const done = () => { chips.splice(chips.indexOf(chip), 1); renderChips(); };
    if (mask) {
      const acc = document.createElement('button'); acc.type = 'button'; acc.textContent = 'Accept mask';
      acc.setAttribute('aria-label', `Accept mask ${mask.label} and apply: ${c.text}`);
      acc.addEventListener('click', () => {
        try { app.masks.addRegion(mask.id, c.ops, DEFAULT_FEATHER); done(); app.say(`Applied: ${c.text}, inside the mask "${mask.label}".`); } catch (e) { app.fail(e); }
      });
      const ed = document.createElement('button'); ed.type = 'button'; ed.className = 'secondary'; ed.textContent = 'Edit mask';
      ed.setAttribute('aria-label', `Edit mask ${mask.label}`);
      ed.addEventListener('click', () => { app.masks.select(mask.id); $('mask-select').focus(); app.say(`Editing mask "${mask.label}". Come back and choose Accept mask when it fits.`); });
      row.append(acc, ed);
    }
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'secondary'; cancel.textContent = 'Cancel';
    cancel.setAttribute('aria-label', `Cancel: ${c.text}`);
    cancel.addEventListener('click', () => { done(); if (mask) app.masks.discardIfPending(mask.id); app.say('Region edit cancelled. Nothing was changed.'); });
    li.append(t, row);
    row.append(cancel);
    chips.push(chip);
    renderChips();
  }
  async function execute(plan, text) {
    if (!app.hasImage) { app.fail(new Error('Open a photo first.')); return; }
    app.clearError();
    try {
      const needsAuto = plan.ops.some((o) => o.intent === 'auto_correct');
      const autoState = needsAuto ? await app.autoCorrectState() : null;
      const res = applyPlan(app.history.state, plan, { autoState, removal: !!(app.generative && app.generative.available()) });
      if (res.invalid) { app.fail(new Error('That request could not be applied.')); return; }
      if (res.changed) app.setState(res.state);
      for (const c of res.commands) {
        if (c.intent === 'undo') app.undo();
        else if (c.intent === 'redo') app.redo();
        else if (c.intent === 'show_original') { document.querySelector('input[name="view"][value="original"]').checked = true; app.redraw(); }
        else if (c.intent === 'match_reference_prompt') $('ref-file').focus();
        else if (c.intent === 'propose_removal' && app.generative) await app.generative.open(text); // opens the separate generative mode; nothing is changed
      }
      for (const c of res.chips) {
        const std = app.standard;
        if (c.phrase === 'water' && std && std.textMasksForWater()) {
          const m = await std.proposeMask('water');
          if (m) { m.pending = true; addChip(c, m); } else addChip(c, null, 'No mask could be proposed. Draw a mask named water and ask again.');
        } else if (c.phrase === 'water') {
          const m = await app.masks.ensureWater();
          if (m) { m.pending = true; app.masks.select(m.id); addChip(c, m); } else addChip(c, null, 'No water-coloured area was found. Draw a mask named water and ask again.');
        } else {
          const m = app.masks.byLabel(c.phrase);
          if (m) { app.masks.select(m.id); addChip(c, m); }
          else if (std && std.regionsOn()) { const p = await std.proposeMask(c.phrase); if (p) addChip(c, p); else addChip(c, null, `No mask could be proposed for "${c.phrase}".`); }
          else addChip(c, null, `There is no mask named "${c.phrase}".`);
        }
      }
      showResult(text, res, plan.unsupported.length ? { plan, suggestions: heldSuggestions } : null);
      const parts = [...res.applied];
      if (res.chips.length) parts.push(`${res.chips.length} region edit${res.chips.length === 1 ? '' : 's'} waiting for a mask`);
      app.say(parts.length ? `Applied ${parts.length === 1 ? '' : parts.length + ' changes: '}${parts.join('; ')}. One undo step.` : (res.commands.length ? 'Done.' : (plan.unsupported.length ? 'Nothing was changed. See the list below the box.' : 'Nothing to change.')));
    } catch (e) { app.fail(e); }
  }
  let heldSuggestions = [];
  async function submit(textArg) {
    const text = typeof textArg === 'string' ? textArg : $('phrase').value;
    $('clarify').textContent = '';
    const ctx = { maskLabels: app.masks ? app.masks.labels() : [] };
    let r = null;
    if (app.wide && app.wide.llmOn()) { $('plan-view').textContent = 'Reading the request with the language model on this device...'; r = await app.wide.parse(text, ctx); }
    if (!r && app.standard && app.standard.matcherOn()) { $('plan-view').textContent = 'Matching the wording on this device...'; r = await app.standard.match(text, ctx); }
    const via = r ? (r.trace && r.trace.via && !Array.isArray(r.trace) ? 'language-model' : 'matcher') : 'rules';
    if (!r) r = parseRequest(text, ctx);
    app.diagnostics.lastPhrase = { text, via, plan: r.ok ? r.plan : null };
    if (!r.ok) {
      const host = $('plan-view'); host.textContent = '';
      line(host, r.message, 'refused');
      app.say(r.message);
      return;
    }
    heldSuggestions = r.suggestions;
    if (r.plan.clarify) {
      heldPlan = r.plan;
      showResult(text, null, r);
      showClarify(r.plan);
      app.say(`${r.plan.clarify.question} Choose one of the buttons. Nothing is applied yet.`);
      return;
    }
    heldPlan = null;
    if (via === 'matcher' && r.trace) app.diagnostics.lastTrace = r.trace;
    if (!r.plan.ops.length) { showResult(text, null, r); app.say(r.plan.unsupported.length ? 'Nothing was changed. See the list below the box.' : 'Nothing to change.'); return; }
    return execute(r.plan, text);
  }
  app.phrase = { submit }; // M11: the landing examples send a phrase through the same path as the box
  $('phrase-form').addEventListener('submit', (e) => { e.preventDefault(); if (app.hasImage) submit(); });
  for (const b of document.querySelectorAll('.example')) b.addEventListener('click', () => { $('phrase').value = b.dataset.phrase; if (app.hasImage) submit(); });
  app.on('loaded', () => { chips.length = 0; renderChips(); $('plan-view').textContent = ''; $('clarify').textContent = ''; heldPlan = null; enable(); });
  enable();
}
