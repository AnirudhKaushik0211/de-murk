// Wide request layer on the page (M9; design 11.3, FR-40). The language model was evaluated (G4, G5: behind the rules and the matcher) and removed from the product in M10:
// no manifest entry, no switch. This code stays for the evaluation harness (eval/run-parse.mjs installs the model by hand). With the language model installed the phrase box reads the request with
// the on-device language model (lang/llm-plan.mjs): the model's answer must pass the plan validator (one retry), otherwise the user sees a refusal and the Standard
// matcher (if on) or the fixed rules answer instead. The model returns text only; the fixed filters make every pixel change (design 10).
import { llmRequest } from '../lang/llm-plan.mjs';
import { parseRequest } from '../lang/rules.mjs';
export function initWide(app) {
  const $ = app.$;
  const m = app.models;
  const W = {
    llmOn: () => !!m && m.has('llm'), // false in the product: the language model was removed in M10 (docs/DECISIONS.md M10-02); only the evaluation harness installs it
    removalOn: () => !!m && m.has('lama'),
  };
  app.wide = W;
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
}
