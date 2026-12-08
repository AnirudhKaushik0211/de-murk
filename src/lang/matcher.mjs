// STANDARD request matcher (design 11.2, FR-31, AC-19). A sentence-embedding model (MiniLM, on-device, in ai/worker-embed.mjs) turns each clause into a
// vector; this module compares it with the exemplar phrases of eval/exemplars.json (a copy ships as lang/exemplars.json) and decides, per clause:
//   accept  when the best class score s1 >= tau_hi and s1 - s2 >= delta,
//   ask     (a clarification with 2 or 3 buttons, nothing applied) when s1 >= tau_lo,
//   refuse  (unsupported, nothing applied) otherwise.
// Classes are the 22 catalogue intents plus two exemplar-only classes: "clarify" (vague requests: ask, offering Auto-correct) and "refuse" (out of scope).
// The rule parser (lang/rules.mjs) still supplies degree words, numeric amounts and targets; where it found an exact lexicon phrase and the matcher picks a
// different intent, the matcher's intent is used only with an accept-level score, otherwise the user is asked (design 11.2). The matcher never guesses
// below its thresholds and never edits pixels: it returns an EditPlan, validated by core/schema.mjs, that the fixed filters apply.
import { validateEditPlan, REGION_INTENTS, INTENTS } from '../core/schema.mjs';
import { parseRequest, normalisePhrase, splitClauses, MAX_INPUT_CHARS } from './rules.mjs';
import { INTENT_LABEL, DEGREE_BIT, DEGREE_LOT, WATER_WORDS } from './lexicon.mjs';
// Provisional values (design 11.2) and the pre-declared grid of 3 values each (eval-plan 5.1). The chosen values are frozen in eval/params-frozen.json.
export const MATCHER_GRID = Object.freeze({ tau_hi: [0.5, 0.55, 0.6], tau_lo: [0.3, 0.35, 0.4], delta: [0.04, 0.08, 0.12] });
// Chosen on the DEV requests only by the pre-declared rule (eval/results/matcher-tuning-dev.json, docs/DECISIONS.md M8-04).
export const MATCHER_THRESHOLDS = Object.freeze({ tau_hi: 0.5, tau_lo: 0.35, delta: 0.12 });
const PSEUDO = new Set(['clarify', 'refuse']);
const MAX_OPS = 6;
const NOT_STANDARD_REMOVAL = 'removing objects needs the generative mode of the Wide level, which is not part of this version.';
const OUT_OF_SCOPE = 'that is not one of the edits this tool can make. It changes colour and light with fixed filters only.';
const truncate = (s, n) => (s.length <= n ? s : s.slice(0, n - 3) + '...');
// exemplars: { intent: [phrases] }. vectors: Float32Array, one normalised row of `dim` numbers per phrase, in the order of exemplarList(exemplars).
export function exemplarList(exemplars) {
  const out = [];
  for (const [cls, phrases] of Object.entries(exemplars)) for (const p of phrases) out.push({ cls, text: p });
  return out;
}
export function buildIndex(exemplars, vectors, dim) {
  const list = exemplarList(exemplars);
  if (vectors.length !== list.length * dim) throw new Error('exemplar vectors do not match the exemplar list');
  for (const { cls } of list) if (!PSEUDO.has(cls) && !INTENTS.includes(cls)) throw new Error(`exemplar class ${cls} is not an intent`);
  return { list, vectors, dim, classes: [...new Set(list.map((x) => x.cls))] };
}
// Class scores for one clause vector: max cosine over the class's exemplars (vectors are normalised, so cosine is the dot product). Sorted, best first.
export function classScores(vec, index) {
  const best = new Map();
  const { list, vectors, dim } = index;
  for (let r = 0; r < list.length; r++) {
    let s = 0;
    const o = r * dim;
    for (let k = 0; k < dim; k++) s += vec[k] * vectors[o + k];
    const c = list[r].cls;
    if (!best.has(c) || s > best.get(c)) best.set(c, s);
  }
  return [...best.entries()].map(([cls, score]) => ({ cls, score })).sort((a, b) => b.score - a.score || (a.cls < b.cls ? -1 : 1));
}
// Degree word ("a bit", "way", ...) and numeric amount of a clause, read the same way as the rule parser reads them.
export function clauseAmount(words) {
  const text = ' ' + words.join(' ') + ' ';
  let m = /\s(\d+(?:\.\d+)?)\s?(?:%|percent)\s/.exec(text);
  if (m && Number(m[1]) <= 100) return Number(m[1]) / 100;
  const has = (list) => list.some((p) => text.includes(' ' + p + ' '));
  if (has(DEGREE_BIT)) return 'bit';
  if (has(DEGREE_LOT)) return 'lot';
  return 'normal';
}
// Target of a clause: the water (rough heuristic or the Regions mask), a mask the user named, or (when Regions is installed) a named subject such as
// "the diver". Returns 'global' or {region}.
export function clauseTarget(words, { maskLabels = [], regions = false } = {}) {
  const text = words.join(' ');
  for (const l of maskLabels) if (l && (' ' + text + ' ').includes(' ' + l + ' ')) return { region: l };
  for (const w of words) if (WATER_WORDS.has(w)) return { region: 'water' };
  if (regions) {
    const m = /\b(?:on|of|in|for|around|to)\s+(?:the\s+)?([a-z]+(?:\s[a-z]+)?)$/.exec(text);
    if (m && !['photo', 'picture', 'image', 'shot', 'colours', 'colors', 'shadows', 'highlights', 'whole', 'it'].includes(m[1].split(' ')[0])) return { region: m[1] };
  }
  return 'global';
}
// Clarification buttons offer edits, not commands (undo, redo, reset, show original, reference match, removal); Auto-correct is added for vague requests.
const NOT_OFFERED = new Set(['propose_removal', 'undo', 'redo', 'reset_all', 'show_original', 'match_reference_prompt', 'auto_correct']);
const realTop = (scores, n) => scores.filter((s) => !PSEUDO.has(s.cls) && !NOT_OFFERED.has(s.cls)).slice(0, n).map((s) => s.cls);
function clarifyFor(scores, withAuto) {
  const ids = [];
  if (withAuto) ids.push('auto_correct');
  for (const c of realTop(scores, 3)) if (!ids.includes(c) && ids.length < 3) ids.push(c);
  return ids.slice(0, 3).map((intent) => ({ label: INTENT_LABEL[intent], intent }));
}
// One clause. embedding: its vector. Returns { kind: 'ops'|'clarify'|'unsupported', ops, clarify, reason, trace }.
export function decideClause(words, vec, index, th, ctx = {}) {
  const scores = classScores(vec, index);
  const s1 = scores[0].score, s2 = scores.length > 1 ? scores[1].score : -1;
  const c1 = scores[0].cls;
  const accept = s1 >= th.tau_hi && s1 - s2 >= th.delta;
  const trace = { top: scores.slice(0, 3).map((s) => ({ cls: s.cls, score: Math.round(s.score * 1e4) / 1e4 })), decision: null };
  let rule = parseRequest(words.join(' '), { maskLabels: ctx.maskLabels || [] });
  // with the Regions download, a subject the user names ("brighter on the diver") is a target the mask proposal can serve: read the clause again with that name
  const named = ctx.regions && rule.ok && !rule.plan.ops.length && rule.plan.unsupported.length ? /no mask is named "([^"]+)"/.exec(rule.plan.unsupported[0].reason) : null;
  if (named) { const again = parseRequest(words.join(' '), { maskLabels: [...(ctx.maskLabels || []), named[1]] }); if (again.ok && again.plan.ops.length) rule = again; }
  const rulePlan = rule.ok ? rule.plan : null;
  const ruleIntents = rulePlan ? rulePlan.ops.map((o) => o.intent) : [];
  const amount = clauseAmount(words);
  const target = clauseTarget(words, ctx);
  const opFor = (intent) => ({ intent, amount, target: intent === 'clearer_water' || !REGION_INTENTS.includes(intent) ? 'global' : target });
  const done = (r, decision) => { trace.decision = decision; return { ...r, trace }; };
  // the rule parser explained the whole clause (exact lexicon phrases, and every other word is a degree, an amount or a known target): rules decide
  if (ruleIntents.length && !rulePlan.unsupported.length && !rulePlan.clarify) return done({ kind: 'ops', ops: rulePlan.ops }, 'rules (whole clause explained)');
  // the rule parser found exact lexicon phrases but not for every word
  if (ruleIntents.length) {
    if (PSEUDO.has(c1) || ruleIntents.includes(c1)) return done({ kind: 'ops', ops: rulePlan.ops }, 'rules (matcher agrees or names no edit)');
    if (accept && c1 !== 'propose_removal') return done({ kind: 'ops', ops: [opFor(c1)] }, 'matcher over rules (accept-level score)');
    const opts = [...new Set([ruleIntents[0], ...realTop(scores, 2)])].slice(0, 3).map((intent) => ({ label: INTENT_LABEL[intent], intent }));
    if (opts.length >= 2) return done({ kind: 'clarify', clarify: { question: 'Which change did you mean?', options: opts } }, 'ask: rules and matcher disagree');
    return done({ kind: 'ops', ops: rulePlan.ops }, 'rules');
  }
  const ruleReason = rulePlan && rulePlan.unsupported.length ? rulePlan.unsupported[0].reason.replace(/^cannot do that in Lite: /, '') : null;
  // a closed refusal class of the rule parser (remove, add, protect, crop, ...) is a refusal unless the matcher is sure of an edit
  const ruleRefusal = rule.ok && !ruleIntents.length && ruleReason && !/fixed phrases/.test(ruleReason) && !/no mask is named/.test(ruleReason);
  if (ruleRefusal && !(accept && !PSEUDO.has(c1) && c1 !== 'propose_removal')) return done({ kind: 'unsupported', reason: /removing or hiding/.test(ruleReason) ? NOT_STANDARD_REMOVAL : ruleReason }, 'refuse: closed refusal class of the rules');
  if (accept) {
    if (c1 === 'refuse') return done({ kind: 'unsupported', reason: ruleReason && !/fixed phrases/.test(ruleReason) ? ruleReason : OUT_OF_SCOPE }, 'refuse (accept-level score)');
    if (c1 === 'propose_removal') return done({ kind: 'unsupported', reason: NOT_STANDARD_REMOVAL }, 'removal is not part of Standard');
    if (c1 === 'clarify') return done({ kind: 'clarify', clarify: { question: 'What should change? Auto-correct is a good start.', options: clarifyFor(scores, true) } }, 'ask: vague request');
    return done({ kind: 'ops', ops: [opFor(c1)] }, 'accept');
  }
  if (s1 >= th.tau_lo) {
    const withAuto = scores.slice(0, 3).some((s) => s.cls === 'clarify');
    const opts = clarifyFor(scores, withAuto);
    if (opts.length >= 2) return done({ kind: 'clarify', clarify: { question: 'Did you mean one of these?', options: opts } }, 'ask: below accept level or small margin');
  }
  return done({ kind: 'unsupported', reason: ruleReason && !/fixed phrases/.test(ruleReason) ? ruleReason : OUT_OF_SCOPE }, 'refuse: below the floor');
}
// Embeddings are computed one text at a time. The 8-bit model quantises its activations per tensor (DynamicQuantizeLinear), so a vector depends on the
// other texts in a padded batch; one text per call gives the same vector in the browser and in Node whatever the request looks like.
export async function embedEach(embed, texts) {
  const out = [];
  for (const t of texts) out.push((await embed([t]))[0]);
  return out;
}
// Whole request. embed: async (texts) => array of Float32Array vectors (one per text). Returns the same shape as rules.parseRequest plus `trace`.
export async function matchRequest(text, { embed, index, thresholds = MATCHER_THRESHOLDS, maskLabels = [], regions = false } = {}) {
  const raw = typeof text === 'string' ? text : '';
  if (!raw.trim()) return { ok: false, code: 'E_EMPTY', message: 'Type a request, for example "less green".' };
  if (raw.length > MAX_INPUT_CHARS) return { ok: false, code: 'E_TOO_LONG', message: `Requests can be at most ${MAX_INPUT_CHARS} characters.` };
  const labels = maskLabels.map((l) => normalisePhrase(l)).filter(Boolean);
  const clauses = splitClauses(normalisePhrase(raw));
  if (!clauses.length) return { ok: false, code: 'E_EMPTY', message: 'Type a request, for example "less green".' };
  const vecs = await embedEach(embed, clauses.map((c) => c.join(' ')));
  const ops = [], unsupported = [], trace = [];
  let clarify = null;
  clauses.forEach((words, i) => {
    const r = decideClause(words, vecs[i], index, thresholds, { maskLabels: labels, regions });
    trace.push({ clause: words.join(' '), ...r.trace });
    if (r.kind === 'ops') {
      for (const o of r.ops) { if (ops.length < MAX_OPS) ops.push(o); else if (unsupported.length < MAX_OPS) unsupported.push({ clause: truncate(words.join(' '), 80), reason: 'at most 6 changes in one request' }); }
    } else if (r.kind === 'clarify') {
      if (!clarify) clarify = r.clarify;
      else if (unsupported.length < MAX_OPS) unsupported.push({ clause: truncate(words.join(' '), 80), reason: 'one question at a time: ask about this part again afterwards' });
    } else if (unsupported.length < MAX_OPS) unsupported.push({ clause: truncate(words.join(' '), 80), reason: truncate(r.reason, 120) });
  });
  // with a question pending nothing is applied (the chosen option is added to the other parts when the user answers, as in the rule phrase box)
  const plan = { v: 1, ops, clarify, unsupported };
  const v = validateEditPlan(plan);
  if (!v.ok) return { ok: false, code: 'E_PLAN', message: 'That request could not be turned into a valid plan.', errors: v.errors, plan, trace };
  return { ok: true, plan: v.value, suggestions: [], notes: clarify ? ['Nothing is applied until you choose.'] : [], trace };
}
