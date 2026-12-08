// WIDE request layer, decision side (design 11.3, FR-40, FR-51, AC-22). Turns one request into a validated EditPlan with the on-device language model:
//   text -> messages -> model text -> first JSON object -> core/schema.validateEditPlan
//   invalid -> one retry with the validator's error list appended -> still invalid -> an honest refusal, then the Standard matcher if it is installed, else the rules.
// The model is injected as `generate(messages) => Promise<string>`, so this module has no model, no DOM and no pixels: whatever the model says, the only way out
// is a plan that the validator accepted, or a refusal. Region names other than the water need the Regions download; without it the operation becomes an
// unsupported entry (design 11.3, last bullet).
import { validateEditPlan, normaliseText } from '../core/schema.mjs';
import { MAX_INPUT_CHARS } from './rules.mjs';
import { buildMessages, extractJson } from './llm-prompt.mjs';
const MAX_OPS = 6;
const truncate = (s, n) => (s.length <= n ? s : s.slice(0, n - 3) + '...');
export const REFUSAL_TEXT = "I couldn't turn that into edits I support.";
function emptyPlan(unsupported = []) { return { v: 1, ops: [], clarify: null, unsupported }; }
// Moves operations whose region the page cannot serve into `unsupported`. allowed: lower-case phrases that have a mask source (water, user masks, Regions).
export function limitRegions(plan, { regions = false, maskLabels = [] } = {}) {
  const ok = new Set(['water', ...maskLabels.map((l) => normaliseText(l).toLowerCase())]);
  const ops = [], unsupported = [...plan.unsupported];
  for (const op of plan.ops) {
    if (op.target !== 'global' && !regions && !ok.has(String(op.target.region).toLowerCase())) {
      if (unsupported.length < MAX_OPS) unsupported.push({ clause: truncate(`${op.intent.replace(/_/g, ' ')} on ${op.target.region}`, 80), reason: 'naming objects needs the Regions download' });
      continue;
    }
    ops.push(op);
  }
  return { ...plan, ops, unsupported };
}
// opts: { generate (required), fallback: async (text) => result of the same shape, or null; regions, maskLabels; variant (dev comparison of prompt variants only) }
// Returns { ok, plan, suggestions, notes, trace } like lang/rules.parseRequest. trace: { via: 'llm'|'fallback', attempts, raw, errors, llmPlan, fallbackFrom }.
export async function llmRequest(text, { generate, fallback = null, regions = false, maskLabels = [], variant = undefined } = {}) {
  const raw = typeof text === 'string' ? text : '';
  if (!raw.trim()) return { ok: false, code: 'E_EMPTY', message: 'Type a request, for example "less green".' };
  if (raw.length > MAX_INPUT_CHARS) return { ok: false, code: 'E_TOO_LONG', message: `Requests can be at most ${MAX_INPUT_CHARS} characters.` };
  const clean = normaliseText(raw);
  if (!clean) return { ok: false, code: 'E_EMPTY', message: 'Type a request, for example "less green".' }; // only control characters
  const trace = { via: 'llm', attempts: 0, raw: [], errors: [], llmPlan: null, fallbackFrom: null };
  let errors = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    trace.attempts++;
    let out = '';
    try { out = String(await generate(buildMessages(clean, errors, variant))); } catch (e) { trace.raw.push(`[error] ${String(e && e.message || e).slice(0, 120)}`); trace.errors.push([{ path: '$', message: 'the model did not answer' }]); break; }
    trace.raw.push(out.slice(0, 600));
    const obj = extractJson(out);
    const v = obj === null ? { ok: false, errors: [{ path: '$', rule: 'json', message: 'no JSON object found' }] } : validateEditPlan(obj);
    if (v.ok) {
      const plan = limitRegions(v.value, { regions, maskLabels });
      trace.llmPlan = v.value;
      return { ok: true, plan, suggestions: [], notes: plan.clarify ? ['Nothing is applied until you choose.'] : [], trace };
    }
    trace.errors.push(v.errors.slice(0, 4).map((e) => ({ path: e.path, message: e.message })));
    errors = v.errors;
  }
  // both attempts failed: a visible refusal, then the next level down (design 11.3)
  const refusal = emptyPlan([{ clause: truncate(clean, 80), reason: REFUSAL_TEXT }]);
  if (fallback) {
    const r = await fallback(clean);
    if (r) { trace.via = 'fallback'; trace.fallbackFrom = 'llm-refusal'; return { ...r, trace: { ...(r.trace ? { inner: r.trace } : {}), ...trace } }; }
  }
  trace.via = 'refusal';
  return { ok: true, plan: refusal, suggestions: [], notes: [], trace };
}
