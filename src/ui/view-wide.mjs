// Wide request layer on the page (M9; design 11.3, FR-40). With the language-model download installed and the switch on, the phrase box reads the request with
// the on-device language model (lang/llm-plan.mjs): the model's answer must pass the plan validator (one retry), otherwise the user sees a refusal and the Standard
// matcher (if on) or the fixed rules answer instead. The model returns text only; the fixed filters make every pixel change (design 10).
import { llmRequest } from '../lang/llm-plan.mjs';
import { parseRequest } from '../lang/rules.mjs';
export function initWide(app) {
  const $ = app.$;
  const m = app.models;
  const W = {
    llmOn: () => !!m && m.has('llm') && $('use-llm').checked,
    removalOn: () => !!m && m.has('lama'),
  };
  app.wide = W;
  function showControls() {
    $('llm-row').hidden = !(m && m.has('llm'));
    if (W.llmOn()) $('phrase-note').textContent = 'Language model on: longer or looser requests are read on this device by a small language model and turned into the same fixed list of edits. Its answer is checked before anything is applied. When it fails or is unsure, you see why, and nothing is changed. It cannot add things; removing objects opens the separate generative mode.';
  }
  if (m) m.onChange(showControls);
  $('use-llm').addEventListener('change', () => {
    showControls();
    if (W.llmOn()) return;
    if (app.standard && app.standard.matcherOn()) app.standard.refresh(); else $('phrase-note').textContent = app.phraseNoteLite;
  });
  // Fallback chain of design 11.3: the Standard matcher if it is installed and on, else the rules.
  async function fallbackFor(ctx) {
    return async (text) => {
      if (app.standard && app.standard.matcherOn()) { const r = await app.standard.match(text, ctx); if (r) return r; }
      return parseRequest(text, ctx);
    };
  }
  // Returns the same shape as rules.parseRequest, with trace.via 'llm', 'fallback' or 'refusal'.
  W.parse = async (text, ctx) => {
    const t0 = performance.now();
    const r = await llmRequest(text, {
      generate: (msgs) => m.llm.generate(msgs, { onProgress: (p) => { if (p && typeof p.progress === 'number' && p.progress < 1) app.say(`Loading the language model: ${Math.round(p.progress * 100)} %`); } }),
      fallback: await fallbackFor(ctx),
      regions: !!(app.standard && app.standard.regionsOn()),
      maskLabels: ctx.maskLabels || [],
    });
    app.diagnostics.lastLlm = { text, ms: performance.now() - t0, trace: r.trace || null, plan: r.ok ? r.plan : null };
    if (r.trace && r.trace.via !== 'llm') app.say(r.trace.via === 'fallback' ? 'The language model did not give a usable answer, so the next level read the request instead.' : 'The language model did not give a usable answer, and nothing was changed.');
    return r;
  };
  // For the evaluation and the smoke tests: every level on the same text, through the product's own modules.
  app.diagnostics.parseAll = async (text, levels = ['lite', 'standard', 'wide']) => {
    const out = {};
    const ctx = { maskLabels: [] };
    if (levels.includes('lite')) { const t0 = performance.now(); const r = parseRequest(text, ctx); out.lite = { ms: performance.now() - t0, ok: r.ok, plan: r.ok ? r.plan : null, code: r.ok ? null : r.code }; }
    if (levels.includes('standard') && app.standard) { const t0 = performance.now(); const r = await app.standard.match(text, ctx); out.standard = r ? { ms: performance.now() - t0, ok: r.ok, plan: r.ok ? r.plan : null, code: r.ok ? null : r.code, trace: r.trace || null } : null; }
    if (levels.includes('wide') && m && m.has('llm')) {
      const t0 = performance.now();
      const r = await llmRequest(text, { generate: (msgs) => m.llm.generate(msgs), fallback: await fallbackFor(ctx), regions: !!(app.standard && app.standard.regionsOn()), maskLabels: [] });
      out.wide = { ms: performance.now() - t0, ok: r.ok, plan: r.ok ? r.plan : null, code: r.ok ? null : r.code, trace: r.trace || null };
    }
    return out;
  };
  // llm only (no fallback): the plan the language model itself produced, or the validator errors. Used by the adversarial test (AC-22).
  app.diagnostics.llmOnly = async (text) => {
    const t0 = performance.now();
    const r = await llmRequest(text, { generate: (msgs) => m.llm.generate(msgs), fallback: null, regions: !!(app.standard && app.standard.regionsOn()), maskLabels: [] });
    return { ms: performance.now() - t0, ok: r.ok, plan: r.ok ? r.plan : null, code: r.ok ? null : r.code, trace: r.trace || null };
  };
  showControls();
}
