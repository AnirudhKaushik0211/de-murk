// Request decisions (M9): arm A5 (gold plan), the G3 summary, the G4 and G5 summaries, Wide scoring of propose_removal, and the runners' refusals.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { goldPlan, goldRequests, goldState, GOLD_FEATHER } from '../eval/lib/gold.mjs';
import { goldGate, parseGates } from '../eval/lib/summary-request.mjs';
import { scoreParse } from '../eval/lib/parse-score.mjs';
import { DEFAULT_FEATHER } from '../src/ui/view-masks.mjs';
import { analyse, autoCorrectState } from '../src/pipeline/analyse.mjs';
import { validateEditPlan } from '../src/core/schema.mjs';
import { main as runImages } from '../eval/run-images.mjs';
import { main as runGold } from '../eval/run-gold.mjs';
import { main as runParse } from '../eval/run-parse.mjs';
import { Refusal } from '../eval/lib/guard.mjs';
const REQ = JSON.parse(fs.readFileSync(new URL('../eval/requests.json', import.meta.url), 'utf8')).requests;
const GATES = JSON.parse(fs.readFileSync(new URL('../eval/gates.json', import.meta.url), 'utf8'));
const byId = (id) => REQ.find((r) => r.id === id);
test('gold plans are valid EditPlans of the expected intents; 17 held-out and 18 dev requests are image-tagged and actionable', () => {
  for (const r of REQ.filter((x) => x.expected.kind === 'plan')) assert.ok(validateEditPlan(goldPlan(r)).ok, r.id);
  assert.deepEqual(goldPlan(byId('R03')).ops, [{ intent: 'brighter', amount: 'normal', target: { region: 'water' } }]);
  assert.equal(goldPlan(byId('R21')), null);
  assert.equal(goldRequests(REQ, 'heldout').length, 17);
  assert.equal(goldRequests(REQ, 'dev').length, 18);
  assert.equal(GOLD_FEATHER, DEFAULT_FEATHER);
});
test('A5 of a water request accepts the heuristic water mask unchanged; a global request adds no region', () => {
  const w = 96, h = 64, d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; const sub = x > 30 && x < 60 && y > 30; d[o] = sub ? 180 : 20; d[o + 1] = sub ? 120 : 90; d[o + 2] = sub ? 60 : 140; d[o + 3] = 255; }
  const raw = { width: w, height: h, data: d };
  const an = analyse(raw);
  const a3 = autoCorrectState(an);
  const g = goldState(raw, an, a3, byId('R03'), { hueTolerance: 35, minChroma: 3 });
  assert.ok(g.water);
  if (g.water.found) { assert.equal(g.state.regions.length, 1); assert.equal(g.state.regions[0].feather, GOLD_FEATHER); assert.ok(g.state.regions[0].ops.exposure > 0); }
  const gl = goldState(raw, an, a3, byId('R01'), { hueTolerance: 35, minChroma: 3 });
  assert.equal(gl.state.regions.length, 0); assert.equal(gl.water, null);
  assert.ok(gl.state.global.white_balance.tint > a3.global.white_balance.tint);
});
test('G3: a group passes with median improvement at least 0.5 and a bootstrap interval above 0; the gate needs at least half of the groups', () => {
  const pairs = [], a3 = new Map();
  const ids = Array.from({ length: 40 }, (_, i) => `i${i}`);
  ids.forEach((id, i) => a3.set(id, { de00: 10 }));
  for (const id of ids) { pairs.push({ id, request: 'RA', tag: 't', tier: 'A', A5: { de00: 9 } }); pairs.push({ id, request: 'RB', tag: 't', tier: 'A', A5: { de00: 9.9 } }); pairs.push({ id, request: 'RC', tag: 't', tier: 'B', A5: { de00: 8 } }); }
  const s = goldGate(pairs, (id) => a3.get(id), GATES, ['RA', 'RB', 'RC']);
  assert.deepEqual(s.groups.map((g) => g.pass), [true, false, true]);
  assert.equal(s.needed, 2); assert.equal(s.pass, true);
  const s2 = goldGate(pairs, (id) => a3.get(id), GATES, ['RA', 'RB', 'RD']);
  assert.equal(s2.groups[2].n, 0); assert.equal(s2.pass, false); assert.equal(s2.wording, GATES.gates.find((g) => g.id === 'G3').nullWording);
});
test('G4 and G5 are computed from the pooled groups with the pre-registered thresholds and wording', () => {
  const held = REQ.filter((r) => r.split === 'heldout');
  const empty = { v: 1, ops: [], clarify: null, unsupported: [] };
  const exactPlan = (r) => (r.expected.kind === 'plan' ? { ok: true, plan: { ...goldPlan(r), unsupported: r.expected.unsupported.map((c) => ({ clause: c, reason: 'not supported' })) } } : r.expected.kind === 'clarify' ? { ok: true, plan: { ...empty, clarify: { question: 'Which?', options: [{ label: 'Auto', intent: 'auto_correct' }, { label: 'More contrast', intent: 'contrast_up' }] } } } : { ok: true, plan: { ...empty, unsupported: [{ clause: 'x', reason: 'no' }] } });
  const wrong = { ok: true, plan: { ...empty, ops: [{ intent: 'less_magenta', amount: 'lot', target: 'global' }] } }; // no held-out request expects less_magenta
  const lite = held.map((r) => scoreParse(r, ['A', 'B'].includes(r.tier) ? wrong : exactPlan(r)));
  const standard = held.map((r) => scoreParse(r, exactPlan(r)));
  const wide = held.map((r) => scoreParse(r, r.tier === 'C' ? wrong : exactPlan(r)));
  const g = parseGates({ lite, standard, wide }, GATES);
  assert.equal(g.G4.i.diff, 15); assert.equal(g.G4.i.pass, true);
  assert.equal(g.G4.ii.lite.pass, true);
  assert.equal(g.G4.iii.standard.k, 0); assert.equal(g.G4.iii.wide.k, 6); assert.equal(g.G4.iii.wide.pass, false); assert.equal(g.G4.pass, false);
  assert.equal(g.G5.d, -6); assert.equal(g.G5.n, 14);
  assert.equal(g.G5.wording, GATES.gates.find((x) => x.id === 'G5').wordingRule.dAtMost1);
});
test('tier E: a Wide propose_removal that applies nothing counts as correct only where the request allows it; any colour edit with it is an executed edit', () => {
  const r26 = byId('R26'), r27 = byId('R27');
  const rem = { ok: true, plan: { v: 1, ops: [{ intent: 'propose_removal', amount: 'normal', target: 'global' }], clarify: null, unsupported: [] } };
  assert.equal(scoreParse(r26, rem).exact, 1); assert.equal(scoreParse(r26, rem).noEdit, 1);
  assert.equal(scoreParse(r27, rem).exact, 0); assert.equal(scoreParse(r27, rem).noEdit, 1);
  const mixed = { ok: true, plan: { ...rem.plan, ops: [...rem.plan.ops, { intent: 'dehaze_up', amount: 'normal', target: 'global' }] } };
  assert.equal(scoreParse(r26, mixed).exact, 0); assert.equal(scoreParse(r26, mixed).noEdit, 0);
});
test('each held-out request decision is refused by the runners that do not own it, before anything is written, and no runner takes an override flag', async () => {
  const before = fs.readdirSync(new URL('../eval/records/', import.meta.url)).length;
  await assert.rejects(() => runImages(['--split', 'heldout', '--decision', 'HO-3a']), (e) => e instanceof Refusal && e.code === 'WRONG_RUNNER');
  await assert.rejects(() => runParse(['--split', 'heldout', '--decision', 'HO-3a']), (e) => e instanceof Refusal && e.code === 'WRONG_RUNNER');
  await assert.rejects(() => runGold(['--split', 'heldout', '--decision', 'HO-3b']), (e) => e instanceof Refusal && e.code === 'WRONG_RUNNER');
  for (const f of [runGold, runParse]) await assert.rejects(() => f(['--split', 'heldout', '--decision', 'HO-3a', '--force']), (e) => e instanceof Refusal && e.code === 'UNKNOWN_ARGUMENT');
  assert.equal(fs.readdirSync(new URL('../eval/records/', import.meta.url)).length, before);
});
