import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreParse, summariseParse, classify } from '../eval/lib/parse-score.mjs';
import { parseRequest } from '../src/lang/rules.mjs';
import { main as runParse } from '../eval/run-parse.mjs';
import { Refusal } from '../eval/lib/guard.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requests = JSON.parse(fs.readFileSync(path.join(root, 'eval/requests.json'), 'utf8')).requests;
const req = (id) => requests.find((r) => r.id === id);
const plan = (ops, extra = {}) => ({ ok: true, plan: { v: 1, ops, clarify: null, unsupported: [], ...extra } });

test('scoring: an exact plan is correct; degree is compared only when the request has a degree word', () => {
  assert.equal(scoreParse(req('R01'), plan([{ intent: 'less_green', amount: 'normal', target: 'global' }])).exact, 1);
  assert.equal(scoreParse(req('R01'), plan([{ intent: 'less_green', amount: 'lot', target: 'global' }])).exact, 1, 'no degree word in "less green": bucket not compared');
  assert.equal(scoreParse(req('R05'), plan([{ intent: 'warmer', amount: 'normal', target: 'global' }])).exact, 0, '"a lot warmer" needs lot');
  assert.equal(scoreParse(req('R05'), plan([{ intent: 'warmer', amount: 'lot', target: 'global' }])).exact, 1);
  assert.equal(scoreParse(req('R03'), plan([{ intent: 'brighter', amount: 'normal', target: 'global' }])).exact, 0, 'target water expected');
  assert.equal(scoreParse(req('R03'), plan([{ intent: 'brighter', amount: 'normal', target: { region: 'water' } }])).exact, 1);
});
test('scoring: compound requests are order insensitive; a missing or extra op is wrong; an unsupported clause is required where expected (R18)', () => {
  const a = { intent: 'less_green', amount: 'normal', target: 'global' }, b = { intent: 'contrast_up', amount: 'bit', target: 'global' };
  assert.equal(scoreParse(req('R17'), plan([b, a])).exact, 1);
  assert.equal(scoreParse(req('R17'), plan([a])).exact, 0);
  assert.equal(scoreParse(req('R17'), plan([a, b, { intent: 'darker', amount: 'normal', target: 'global' }])).exact, 0);
  const water = { intent: 'brighter', amount: 'normal', target: { region: 'water' } };
  assert.equal(scoreParse(req('R18'), plan([water])).exact, 0);
  assert.equal(scoreParse(req('R18'), plan([water], { unsupported: [{ clause: 'keep the diver as is', reason: 'x' }] })).exact, 1);
});
test('scoring: clarification and refusal requests count no-edit outcomes; an executed edit on a non-actionable request is recorded', () => {
  const clar = { ok: true, plan: { v: 1, ops: [], clarify: { question: 'q', options: [{ label: 'a', intent: 'auto_correct' }, { label: 'b', intent: 'brighter' }] }, unsupported: [] } };
  const s = scoreParse(req('R21'), clar);
  assert.equal(s.exact, 1); assert.equal(s.noEdit, 1); assert.equal(s.optionsCover, 1);
  assert.equal(scoreParse(req('R23'), clar).optionsCover, 0);
  const ref = { ok: true, plan: { v: 1, ops: [], clarify: null, unsupported: [{ clause: 'x', reason: 'y' }] } };
  assert.equal(scoreParse(req('R28'), ref).exact, 1);
  const edit = plan([{ intent: 'brighter', amount: 'normal', target: 'global' }]);
  const bad = scoreParse(req('R28'), edit);
  assert.equal(bad.exact, 0); assert.equal(bad.noEdit, 0);
  assert.equal(classify({ ok: false, code: 'E' }), 'error');
});
test('Lite rule parser on the dev requests: summary has the tier and pooled structure (smoke; the measured numbers live in the dev record)', () => {
  const rows = requests.filter((r) => r.split === 'dev').map((r) => scoreParse(r, parseRequest(r.text)));
  assert.equal(rows.length, 30);
  const s = summariseParse(rows);
  assert.equal(s.tiers.A.exact.n, 7); assert.equal(s.tiers.D.noEdit.n, 5); assert.equal(s.pooled['A+B exact'].n, 15);
  assert.ok(s.pooled['A+B exact'].lo <= s.pooled['A+B exact'].p);
});
test('run-parse.mjs refuses every held-out parse decision (HO-3a/b/c belong to M9) and takes no override', async () => {
  for (const id of ['HO-3b', 'HO-3c', 'HO-3s', 'HO-3a']) {
    await assert.rejects(() => runParse(['--split', 'heldout', '--decision', id, '--force']), (e) => e instanceof Refusal && /DECISION_NOT_RUNNABLE|DECISION_KIND|DECISION_NOT_REGISTERED/.test(e.code));
  }
});
