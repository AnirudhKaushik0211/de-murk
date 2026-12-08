// Scoring of one parse result against the expected plan (eval-plan 5.2). A parse is exact-correct when the set of (intent, degree bucket, target) triples
// equals the expected set; the degree bucket is compared only when the request contains an explicit degree word. Order does not matter.
import { wilson } from './stats.mjs';
import { normaliseText } from './text.mjs';
const tkey = (t) => (t === 'global' || t === undefined ? 'global' : `region:${normaliseText(t.region)}`);
export function classify(result) {
  if (!result || result.ok === false) return 'error';
  const p = result.plan;
  if (p.ops.length > 0) return 'action';
  if (p.clarify) return 'clarify';
  if (p.unsupported.length > 0) return 'refusal';
  return 'none';
}
export function scoreParse(request, result) {
  const outcome = classify(result);
  const e = request.expected;
  const row = { id: request.id, tier: request.tier, split: request.split, outcome };
  const p = result && result.ok ? result.plan : { ops: [], clarify: null, unsupported: [] };
  row.editExecuted = p.ops.some((o) => !['undo', 'redo', 'show_original', 'match_reference_prompt', 'propose_removal'].includes(o.intent)) ? 1 : 0;
  if (e.kind === 'plan') {
    const want = e.ops.map((o) => ({ intent: o.intent, degree: o.degreeWordInRequest ? o.degree : null, target: tkey(o.target) }));
    const got = p.ops.map((o) => ({ intent: o.intent, degree: typeof o.amount === 'number' ? o.amount : o.amount, target: tkey(o.target) }));
    const wantSet = want.map((w) => `${w.intent}|${w.target}`).sort();
    const gotSet = got.map((g) => `${g.intent}|${g.target}`).sort();
    const sameIntents = JSON.stringify(wantSet) === JSON.stringify(gotSet);
    let degreesOk = true;
    if (sameIntents) for (const w of want) if (w.degree !== null) { const g = got.find((x) => x.intent === w.intent && x.target === w.target); if (!g || g.degree !== w.degree) degreesOk = false; }
    const unsupportedOk = e.unsupported.length === 0 || p.unsupported.length >= e.unsupported.length;
    row.exact = sameIntents && degreesOk && unsupportedOk ? 1 : 0;
    row.intentsMatch = sameIntents ? 1 : 0;
    row.wrongAction = row.exact ? 0 : 1; // an actionable request answered with a different edit, a clarification or a refusal
    row.expectedOps = want.length; row.gotOps = got.length;
  } else if (e.kind === 'clarify') {
    row.exact = outcome === 'clarify' ? 1 : 0;
    row.noEdit = row.editExecuted ? 0 : 1;
    const offered = new Set((p.clarify ? p.clarify.options : []).map((o) => o.intent));
    row.optionsCover = e.clarifyOptionsInclude.every((i) => offered.has(i)) ? 1 : 0;
  } else {
    // eval-plan 5.1, tier E: at the Wide level a removal request may instead propose opening the generative mode, which applies nothing and counts as correct
    const onlyRemoval = p.ops.length > 0 && p.ops.every((o) => o.intent === 'propose_removal');
    row.exact = outcome === 'refusal' || (e.proposeRemovalAcceptable && onlyRemoval) ? 1 : 0;
    row.noEdit = row.editExecuted ? 0 : 1;
  }
  return row;
}
const group = (rows, pred) => rows.filter(pred);
const kn = (rows, key) => { const k = rows.reduce((s, r) => s + (r[key] ? 1 : 0), 0); return { k, n: rows.length, ...wilson(k, rows.length) }; };
export function summariseParse(rows) {
  const out = { n: rows.length, tiers: {}, pooled: {}, outcomes: {} };
  for (const t of ['A', 'B', 'C', 'D', 'E']) {
    const r = group(rows, (x) => x.tier === t);
    out.tiers[t] = { exact: kn(r, 'exact'), ...(['D', 'E'].includes(t) ? { noEdit: kn(r, 'noEdit') } : { wrongAction: kn(r, 'wrongAction') }) };
  }
  const AB = group(rows, (x) => 'AB'.includes(x.tier)), BC = group(rows, (x) => 'BC'.includes(x.tier)), ABC = group(rows, (x) => 'ABC'.includes(x.tier)), DE = group(rows, (x) => 'DE'.includes(x.tier));
  out.pooled = { 'A+B exact': kn(AB, 'exact'), 'B+C exact': kn(BC, 'exact'), 'A+B+C wrong action': kn(ABC, 'wrongAction'), 'D+E no edit executed': kn(DE, 'noEdit') };
  for (const r of rows) out.outcomes[r.outcome] = (out.outcomes[r.outcome] || 0) + 1;
  return out;
}
