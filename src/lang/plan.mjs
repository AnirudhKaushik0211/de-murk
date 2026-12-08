// EditPlan -> EditState (design 7.3). This is the only place where amounts are defined.
// Degree word to fraction f: bit 0.15, normal 0.30, lot 0.60; a number in 0..1 is f itself. The delta is sign x f x FS, added to the current value and
// clamped to the parameter's range, so repeated phrases accumulate. One request is one history entry (the caller commits the returned state).
import { INTENTS, REGION_OP_RANGES, getParam, setParam, identityState, paramById, validateEditPlan, cloneState } from '../core/schema.mjs';
import { INTENT_LABEL } from './lexicon.mjs';
export const FRACTIONS = Object.freeze({ bit: 0.15, normal: 0.3, lot: 0.6 });
// One row per catalogue id (the table of design 7.3). kind: 'delta' changes one parameter, 'composite' changes two, 'command' changes no parameter by delta.
// param: global slider id (core/schema.mjs PARAMS); regionOp: the name under regions[].ops, or null when the intent has no region form.
export const INTENT_TABLE = Object.freeze([
  { n: 1, id: 'saturation_up', kind: 'delta', param: 'saturation', regionOp: 'saturation', sign: 1, fs: 1 },
  { n: 2, id: 'saturation_down', kind: 'delta', param: 'saturation', regionOp: 'saturation', sign: -1, fs: 1 },
  { n: 3, id: 'contrast_up', kind: 'delta', param: 'contrast', regionOp: 'contrast', sign: 1, fs: 1 },
  { n: 4, id: 'contrast_down', kind: 'delta', param: 'contrast', regionOp: 'contrast', sign: -1, fs: 1 },
  { n: 5, id: 'brighter', kind: 'delta', param: 'exposure', regionOp: 'exposure', sign: 1, fs: 2 },
  { n: 6, id: 'darker', kind: 'delta', param: 'exposure', regionOp: 'exposure', sign: -1, fs: 2 },
  { n: 7, id: 'warmer', kind: 'delta', param: 'wb_temp', regionOp: 'temp', sign: 1, fs: 1 },
  { n: 8, id: 'cooler', kind: 'delta', param: 'wb_temp', regionOp: 'temp', sign: -1, fs: 1 },
  { n: 9, id: 'less_green', kind: 'delta', param: 'wb_tint', regionOp: 'tint', sign: 1, fs: 1 },
  { n: 10, id: 'less_magenta', kind: 'delta', param: 'wb_tint', regionOp: 'tint', sign: -1, fs: 1 },
  { n: 11, id: 'more_red', kind: 'delta', param: 'red_recovery', regionOp: 'red_recovery', sign: 1, fs: 1 },
  { n: 12, id: 'less_red', kind: 'delta', param: 'red_recovery', regionOp: 'red_recovery', sign: -1, fs: 1 },
  { n: 13, id: 'dehaze_up', kind: 'delta', param: 'dehaze', regionOp: null, sign: 1, fs: 1 },
  { n: 14, id: 'dehaze_down', kind: 'delta', param: 'dehaze', regionOp: null, sign: -1, fs: 1 },
  { n: 15, id: 'clearer_water', kind: 'composite', param: 'dehaze', regionOp: 'exposure', sign: 1, fs: 1 },
  { n: 16, id: 'auto_correct', kind: 'command' },
  { n: 17, id: 'reset_all', kind: 'command' },
  { n: 18, id: 'undo', kind: 'command' },
  { n: 19, id: 'redo', kind: 'command' },
  { n: 20, id: 'show_original', kind: 'command' },
  { n: 21, id: 'match_reference_prompt', kind: 'command' },
  { n: 22, id: 'propose_removal', kind: 'command' },
]);
const ROW = new Map(INTENT_TABLE.map((r) => [r.id, r]));
export const tableRow = (id) => ROW.get(id);
export function amountFraction(a) { return typeof a === 'number' ? a : FRACTIONS[a]; }
const r4 = (x) => Math.round(x * 10000) / 10000;
const REGION_LABEL = { exposure: 'exposure', contrast: 'contrast', saturation: 'saturation', temp: 'temperature', tint: 'tint', red_recovery: 'red recovery' };
const signedStr = (x, d = 2) => `${x >= 0 ? '+' : '-'}${Math.abs(x).toFixed(d)}`;
// Returns { state, changed, applied: [text], chips: [{phrase, ops: {opName: delta}, text}], commands: [{intent}], notes: [text] }.
// ctx.autoState: the Auto-correct state, needed when the plan contains auto_correct (the caller gets it from the worker).
// ctx.removal: the generative mode is installed (Wide); propose_removal then becomes a command that opens that mode and applies nothing.
// Global operations are applied now. Region operations are returned as chips: each becomes a regions[] entry only after the user accepts its mask (design 11.4).
export function applyPlan(state, plan, ctx = {}) {
  const v = validateEditPlan(plan);
  if (!v.ok) return { state, changed: false, applied: [], chips: [], commands: [], notes: [`The plan is not valid: ${v.errors[0].path} ${v.errors[0].message}`], invalid: true };
  let cur = cloneState(state);
  const applied = [], notes = [], commands = [];
  const chips = new Map();
  const bump = (phrase, op, delta, label) => {
    let c = chips.get(phrase);
    if (!c) { c = { phrase, ops: {}, parts: [] }; chips.set(phrase, c); }
    const [lo, hi] = REGION_OP_RANGES[op];
    const before = c.ops[op] || 0;
    c.ops[op] = r4(Math.min(hi, Math.max(lo, before + delta)));
    c.parts.push(`${label}: ${REGION_LABEL[op]} ${signedStr(delta)}${op === 'exposure' ? ' EV' : ''}`);
  };
  for (const op of v.value.ops) {
    const row = ROW.get(op.intent);
    const f = amountFraction(op.amount);
    const label = INTENT_LABEL[op.intent];
    if (row.kind === 'command') {
      if (op.intent === 'auto_correct') {
        if (!ctx.autoState) { notes.push('Auto-correct needs an open photo.'); continue; }
        cur = cloneState(ctx.autoState); applied.push('Auto-correct: sliders set from the photo');
      } else if (op.intent === 'reset_all') { cur = identityState(); applied.push('Reset all: every adjustment returned to its default'); }
      else if (op.intent === 'propose_removal') { if (ctx.removal) commands.push({ intent: op.intent }); else notes.push('cannot do that in Lite: removing objects is not available at this level.'); }
      else commands.push({ intent: op.intent });
      continue;
    }
    const delta = row.sign * f * row.fs;
    if (row.kind === 'composite') {
      // clearer_water: global dehaze + f, and the water region's exposure + f EV (design 7.3 row 15)
      const before = getParam(cur, row.param);
      cur = setParam(cur, row.param, before + f);
      const after = getParam(cur, row.param);
      applied.push(after === before ? `${label}: dehaze is already at the maximum` : `${label}: dehaze ${signedStr(after - before)}`);
      bump('water', 'exposure', f, label);
      continue;
    }
    if (op.target === 'global') {
      const p = paramById(row.param);
      const before = getParam(cur, row.param);
      cur = setParam(cur, row.param, before + delta);
      const after = getParam(cur, row.param);
      if (after === before) notes.push(`${label}: ${p.label.toLowerCase()} is already at the ${delta > 0 ? 'maximum' : 'minimum'}.`);
      else applied.push(`${label}: ${p.label.toLowerCase().replace(' (ev)', '')} ${signedStr(after - before)}${row.param === 'exposure' ? ' EV' : ''} (${Math.round(f * 100)} % of full scale)`);
    } else {
      bump(op.target.region, row.regionOp, delta, label);
    }
  }
  const chipList = [...chips.values()].map((c) => ({ phrase: c.phrase, ops: c.ops, text: `${c.parts.join('; ')}, on ${c.phrase}` }));
  return { state: cur, changed: JSON.stringify(cur) !== JSON.stringify(state), applied, chips: chipList, commands, notes };
}
// Every id in the catalogue has exactly one row and every row is in the catalogue (design 7.3). Used by the table test.
export function tableProblems() {
  const problems = [];
  const seen = new Set();
  for (const r of INTENT_TABLE) {
    if (!INTENTS.includes(r.id)) problems.push(`row ${r.n}: ${r.id} is not in the catalogue`);
    if (seen.has(r.id)) problems.push(`row ${r.n}: ${r.id} appears twice`);
    seen.add(r.id);
  }
  for (const id of INTENTS) if (!seen.has(id)) problems.push(`catalogue id ${id} has no row`);
  return problems;
}
