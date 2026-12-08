// Standard request matcher (M8; FR-31, AC-19; design 11.2). The decision logic is tested with small hand-made vectors, so no model runs here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildIndex, classScores, decideClause, matchRequest, clauseAmount, clauseTarget, exemplarList, MATCHER_GRID, MATCHER_THRESHOLDS } from '../src/lang/matcher.mjs';
import { validateEditPlan } from '../src/core/schema.mjs';
const DIM = 6;
// axes: 0 green, 1 contrast, 2 bright, 3 vague, 4 out-of-scope, 5 saturation
const unit = (v) => { const n = Math.hypot(...v); return Float32Array.from(v, (x) => x / n); };
const EX = { less_green: ['g1'], contrast_up: ['c1'], brighter: ['b1'], saturation_up: ['s1'], clarify: ['v1'], refuse: ['o1'] };
const VEC = { g1: [1, 0, 0, 0, 0, 0], c1: [0, 1, 0, 0, 0, 0], b1: [0, 0, 1, 0, 0, 0], s1: [0, 0, 0, 0, 0, 1], v1: [0, 0, 0, 1, 0, 0], o1: [0, 0, 0, 0, 1, 0] };
const index = (() => { const list = exemplarList(EX); const flat = new Float32Array(list.length * DIM); list.forEach((x, i) => flat.set(unit(VEC[x.text]), i * DIM)); return buildIndex(EX, flat, DIM); })();
// a fake embedding: each test phrase is given a fixed vector
const PHRASES = {
  'too sickly': [1, 0.1, 0, 0, 0, 0], // clearly green
  'quux frob': [0.05, 1, 0, 0, 0, 0.9], // contrast and saturation close: small margin
  'zzz qqq': [0.1, 0.1, 0.1, 0.1, 0.2, 0.1], // weak everywhere
  'do the thing': [0, 0, 0, 1, 0, 0], // vague
  'bake bread': [0, 0, 0, 0, 1, 0], // out of scope
  'way too sickly': [1, 0.1, 0, 0, 0, 0],
};
const embed = async (texts) => texts.map((t) => unit(PHRASES[t] || [0.1, 0.1, 0.1, 0.1, 0.1, 0.1]));
const th = { tau_hi: 0.55, tau_lo: 0.35, delta: 0.08 };
test('class scores are the max cosine per class, best first', () => {
  const s = classScores(unit([1, 0.1, 0, 0, 0, 0]), index);
  assert.equal(s[0].cls, 'less_green');
  assert.ok(s[0].score > 0.99);
});
test('AC-19: a clear match is accepted; a small margin asks with 2 or 3 buttons and applies nothing; below the floor is refused', async () => {
  const a = await matchRequest('too sickly', { embed, index, thresholds: th });
  assert.deepEqual(a.plan.ops, [{ intent: 'less_green', amount: 'normal', target: 'global' }]);
  const b = await matchRequest('quux frob', { embed, index, thresholds: th });
  assert.equal(b.plan.ops.length, 0);
  assert.ok(b.plan.clarify && b.plan.clarify.options.length >= 2 && b.plan.clarify.options.length <= 3);
  assert.deepEqual(b.plan.clarify.options.slice(0, 2).map((o) => o.intent).sort(), ['contrast_up', 'saturation_up']);
  const c = await matchRequest('zzz qqq', { embed, index, thresholds: { ...th, tau_lo: 0.6 } });
  assert.equal(c.plan.ops.length, 0);
  assert.equal(c.plan.clarify, null);
  assert.equal(c.plan.unsupported.length, 1);
  for (const r of [a, b, c]) assert.ok(validateEditPlan(r.plan).ok);
});
test('the "clarify" exemplar class asks and offers Auto-correct; the "refuse" class refuses; nothing is applied in either case', async () => {
  const v = await matchRequest('do the thing', { embed, index, thresholds: th });
  assert.equal(v.plan.ops.length, 0);
  assert.equal(v.plan.clarify.options[0].intent, 'auto_correct');
  const o = await matchRequest('bake bread', { embed, index, thresholds: th });
  assert.equal(o.plan.ops.length, 0);
  assert.equal(o.plan.clarify, null);
  assert.equal(o.plan.unsupported.length, 1);
});
test('rules supply degree and target; an exact rule parse of the whole clause is kept', async () => {
  const r = await matchRequest('way too sickly', { embed, index, thresholds: th });
  assert.equal(r.plan.ops[0].amount, 'lot');
  const w = await matchRequest('brighter water', { embed, index, thresholds: th });
  assert.deepEqual(w.plan.ops, [{ intent: 'brighter', amount: 'normal', target: { region: 'water' } }]);
  assert.equal(clauseAmount(['a', 'bit', 'warmer']), 'bit');
  assert.equal(clauseAmount(['30', 'percent', 'warmer']), 0.3);
  assert.deepEqual(clauseTarget(['brighter', 'on', 'the', 'diver'], { regions: true }), { region: 'diver' });
  assert.equal(clauseTarget(['brighter', 'on', 'the', 'diver'], { regions: false }), 'global');
});
test('a closed refusal class of the rules (removal) is refused at Standard with the reason, not guessed', async () => {
  const r = await matchRequest('remove the diver', { embed, index, thresholds: th });
  assert.equal(r.plan.ops.length, 0);
  assert.match(r.plan.unsupported[0].reason, /generative mode/);
});
test('the grid is the pre-declared 3 x 3 x 3 one and the chosen thresholds lie on it', () => {
  for (const k of ['tau_hi', 'tau_lo', 'delta']) { assert.equal(MATCHER_GRID[k].length, 3); assert.ok(MATCHER_GRID[k].includes(MATCHER_THRESHOLDS[k]), k); }
});
test('the shipped exemplar copy equals eval/exemplars.json byte for byte', () => {
  assert.ok(fs.readFileSync(new URL('../src/lang/exemplars.json', import.meta.url)).equals(fs.readFileSync(new URL('../eval/exemplars.json', import.meta.url))));
});
test('each clause is embedded on its own (one text per call), so a vector never depends on the other clauses', async () => {
  const calls = [];
  const e = async (t) => { calls.push(t.length); return embed(t); };
  await matchRequest('too sickly and bake bread', { embed: e, index, thresholds: th });
  assert.deepEqual(calls, [1, 1]);
});
test('with the Regions download, a named subject the rules do not know becomes a region target; without it the clause is refused', async () => {
  const withRegions = await matchRequest('brighter on the diver', { embed, index, thresholds: th, regions: true });
  assert.deepEqual(withRegions.plan.ops, [{ intent: 'brighter', amount: 'normal', target: { region: 'diver' } }]);
  const without = await matchRequest('brighter on the diver', { embed, index, thresholds: th, regions: false });
  assert.equal(without.plan.ops.length, 0);
});
test('empty and over-long input are refused before any embedding', async () => {
  let called = 0;
  const e = async (t) => { called++; return embed(t); };
  assert.equal((await matchRequest('', { embed: e, index })).code, 'E_EMPTY');
  assert.equal((await matchRequest('x'.repeat(301), { embed: e, index })).code, 'E_TOO_LONG');
  assert.equal(called, 0);
  void decideClause;
});
