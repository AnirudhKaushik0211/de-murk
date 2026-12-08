// Rule phrase box (design 7.3, 11.1; AC-15; M6). Table-driven: 40 phrases with the expected parameter deltas, refusals that name alternatives,
// clarifications instead of guesses, the 22-row intent table, and a fuzz run. The phrase box is rules, not a model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRequest, normalisePhrase, splitClauses, MAX_INPUT_CHARS } from '../src/lang/rules.mjs';
import { applyPlan, INTENT_TABLE, tableProblems, FRACTIONS } from '../src/lang/plan.mjs';
import { LEXICON, INTENT_LABEL } from '../src/lang/lexicon.mjs';
import { INTENTS, identityState, validateEditState, validateEditPlan, setParam, getParam, PARAMS } from '../src/core/schema.mjs';
const ID = identityState();
const run = (text, state = ID, ctx = {}, autoState = null) => {
  const r = parseRequest(text, ctx);
  assert.ok(r.ok, `${text}: ${JSON.stringify(r)}`);
  return { r, a: applyPlan(state, r.plan, { autoState }) };
};
// [phrase, {param id: expected delta from the identity state}, {chip phrase: {region op: value}}]
const TABLE = [
  ['less green', { wb_tint: 0.3 }], ['more green', { wb_tint: -0.3 }], ['greener', { wb_tint: -0.3 }], ['too green', { wb_tint: 0.3 }],
  ['a bit more contrast', { contrast: 0.15 }], ['a lot more contrast', { contrast: 0.6 }], ['less contrast', { contrast: -0.3 }], ['reduce contrast slightly', { contrast: -0.15 }],
  ['brighter', { exposure: 0.6 }], ['a lot brighter', { exposure: 1.2 }], ['much brighter', { exposure: 1.2 }], ['too dark', { exposure: 0.6 }], ['brighten it by 20%', { exposure: 0.4 }],
  ['a bit darker', { exposure: -0.3 }], ['darker', { exposure: -0.6 }], ['too bright', { exposure: -0.6 }],
  ['warmer', { wb_temp: 0.3 }], ['a bit warmer', { wb_temp: 0.15 }], ['less blue', { wb_temp: 0.3 }], ['cooler', { wb_temp: -0.3 }], ['bluer', { wb_temp: -0.3 }],
  ['more saturated', { saturation: 0.3 }], ['a lot more saturation', { saturation: 0.6 }], ['less saturated', { saturation: -0.3 }], ['tone down the colours', { saturation: -0.3 }],
  ['more red', { red_recovery: 0.3 }], ['less red', { red_recovery: -0.3 }], ['a bit less red', { red_recovery: -0.15 }],
  ['dehaze', { dehaze: 0.3 }], ['less haze', { dehaze: 0.3 }], ['a lot less haze', { dehaze: 0.6 }],
  ['clearer water', { dehaze: 0.3 }, { water: { exposure: 0.3 } }],
  ['brighter water', {}, { water: { exposure: 0.6 } }], ['make the water brighter', {}, { water: { exposure: 0.6 } }],
  ['less green in the water', {}, { water: { tint: 0.3 } }], ['a bit more contrast on the water', {}, { water: { contrast: 0.15 } }],
  ['warmer and more contrast', { wb_temp: 0.3, contrast: 0.3 }], ['less green, a bit brighter', { wb_tint: 0.3, exposure: 0.3 }],
  ['please make it a bit brighter', { exposure: 0.3 }], ['bring back the reds and a bit more saturation', { red_recovery: 0.3, saturation: 0.15 }],
];
test('AC-15: 40 table phrases give the expected parameter deltas and region chips', () => {
  assert.ok(TABLE.length >= 40, `${TABLE.length} rows`);
  for (const [text, want, chips] of TABLE) {
    const { a } = run(text);
    for (const p of PARAMS) {
      const got = Math.round((getParam(a.state, p.id) - getParam(ID, p.id)) * 1e6) / 1e6;
      assert.equal(got, want[p.id] || 0, `${text}: ${p.id}`);
    }
    const got = Object.fromEntries(a.chips.map((c) => [c.phrase, c.ops]));
    assert.deepEqual(got, chips || {}, `${text}: chips`);
    assert.ok(validateEditState(a.state).ok);
  }
});
test('AC-15: commands and the whole table of 22 intents', () => {
  assert.equal(INTENT_TABLE.length, 22);
  assert.deepEqual(tableProblems(), []);
  assert.deepEqual(INTENT_TABLE.map((r) => r.id), [...INTENTS]);
  assert.deepEqual(INTENT_TABLE.map((r) => r.n), Array.from({ length: 22 }, (_, i) => i + 1));
  const auto = setParam(setParam(ID, 'exposure', 0.5), 'contrast', 0.15);
  assert.deepEqual(run('auto-correct', ID, {}, auto).a.state, auto);
  assert.deepEqual(run('fix the colours', ID, {}, auto).a.state, auto);
  assert.deepEqual(run('reset all', auto).a.state, ID);
  for (const [t, intent] of [['undo', 'undo'], ['redo', 'redo'], ['show the original', 'show_original'], ['match a reference', 'match_reference_prompt']]) {
    const { a } = run(t, auto);
    assert.deepEqual(a.commands, [{ intent }], t);
    assert.deepEqual(a.state, auto, `${t} changes no parameter`);
  }
});
test('the amount table of design 7.3 and accumulation with clamping', () => {
  assert.deepEqual(FRACTIONS, { bit: 0.15, normal: 0.3, lot: 0.6 });
  let s = ID;
  for (let i = 0; i < 5; i++) s = run('a lot brighter', s).a.state;
  assert.equal(s.global.exposure, 2, 'exposure stops at its range');
  const a = run('a lot brighter', s).a;
  assert.equal(a.changed, false);
  assert.ok(a.notes.some((n) => /already at the maximum/.test(n)));
  assert.equal(run('less dehaze').a.state.global.dehaze, 0, 'dehaze never goes below 0');
  assert.ok(run('less dehaze').a.notes.some((n) => /already at the minimum/.test(n)));
  s = run('brighter').a.state; s = run('brighter', s).a.state;
  assert.equal(s.global.exposure, 1.2, 'repeated phrases accumulate');
});
const REFUSED = ['remove the boat', 'erase the diver', 'add a shark', 'make it look like a painting', 'sharpen the image', 'blur the background', 'crop the picture', 'rotate it', 'keep the diver as is', 'turn it into black and white', 'put a dolphin in the water', 'denoise it'];
test('AC-15: unsupported requests are refused honestly, change nothing, and name at least two supported alternatives', () => {
  assert.ok(REFUSED.length >= 10);
  for (const t of REFUSED) {
    const r = parseRequest(t);
    assert.ok(r.ok, t);
    assert.equal(r.plan.ops.length, 0, `${t}: no operation`);
    assert.ok(r.plan.unsupported.length >= 1, `${t}: listed as unsupported`);
    assert.match(r.plan.unsupported[0].reason, /^cannot do that in Lite/, t);
    assert.ok(new Set(r.suggestions).size >= 2, `${t}: at least two alternatives (${r.suggestions})`);
    for (const s of r.suggestions) assert.ok(parseRequest(s).plan.ops.length > 0, `suggestion "${s}" is itself supported`);
    assert.deepEqual(applyPlan(ID, r.plan).state, ID);
  }
});
test('a compound request applies the supported part and reports the rest (design 11.5)', () => {
  const r = parseRequest('make the water brighter but keep the diver as is');
  assert.equal(r.plan.ops.length, 1);
  assert.deepEqual(r.plan.ops[0], { intent: 'brighter', amount: 'normal', target: { region: 'water' } });
  assert.equal(r.plan.unsupported.length, 1);
  assert.match(r.plan.unsupported[0].reason, /protect a region/);
});
test('bare axis words are not guessed: the user is asked, and nothing else is applied', () => {
  for (const [t, ids] of [['contrast', ['contrast_up', 'contrast_down']], ['saturation', ['saturation_up', 'saturation_down']], ['brightness', ['brighter', 'darker']], ['the green', ['less_green', 'less_magenta']], ['make it better', ['auto_correct', 'brighter', 'contrast_up']]]) {
    const r = parseRequest(t);
    assert.ok(r.plan.clarify, t);
    assert.ok(r.plan.clarify.options.length >= 2 && r.plan.clarify.options.length <= 3);
    assert.deepEqual(r.plan.clarify.options.map((o) => o.intent), ids, t);
    assert.equal(r.plan.ops.length, 0);
  }
});
test('a region target other than water needs a mask of that name', () => {
  const none = parseRequest('brighten the diver');
  assert.equal(none.plan.ops.length, 0);
  assert.match(none.plan.unsupported[0].reason, /no mask is named "diver"/);
  const withMask = parseRequest('a bit brighter on the diver', { maskLabels: ['Diver'] });
  assert.deepEqual(withMask.plan.ops, [{ intent: 'brighter', amount: 'bit', target: { region: 'diver' } }]);
  const chip = applyPlan(ID, withMask.plan).chips[0];
  assert.equal(chip.phrase, 'diver');
  assert.deepEqual(chip.ops, { exposure: 0.3 });
  const noRegion = parseRequest('less haze in the water');
  assert.equal(noRegion.plan.ops.length, 0);
  assert.match(noRegion.plan.unsupported[0].reason, /whole photo/);
});
test('input limits: empty and over 300 characters', () => {
  assert.equal(parseRequest('').code, 'E_EMPTY');
  assert.equal(parseRequest('   \n ').code, 'E_EMPTY');
  assert.equal(parseRequest(undefined).code, 'E_EMPTY');
  assert.equal(parseRequest('a'.repeat(MAX_INPUT_CHARS + 1)).code, 'E_TOO_LONG');
  assert.ok(parseRequest('a'.repeat(MAX_INPUT_CHARS)).ok);
});
test('the lexicon is large enough, uses only catalogue ids, and every phrase maps back to its own intent', () => {
  assert.ok(LEXICON.length >= 120, `${LEXICON.length} entries`);
  const problems = [];
  for (const [phrase, intent] of LEXICON) {
    if (!INTENTS.includes(intent)) problems.push(`${phrase}: unknown intent ${intent}`);
    if (phrase !== phrase.toLowerCase() || /[^a-z ]/.test(phrase)) problems.push(`${phrase}: not plain lower case`);
    const r = parseRequest(phrase);
    const got = r.ok && r.plan.ops.map((o) => o.intent);
    if (!got || !got.includes(intent)) problems.push(`"${phrase}" should give ${intent}, gave ${JSON.stringify(got)} ${r.ok ? JSON.stringify(r.plan.unsupported) : ''}`);
  }
  assert.deepEqual(problems, []);
  for (const id of INTENTS) assert.ok(INTENT_LABEL[id], `label for ${id}`);
});
test('normalisation and clause splitting', () => {
  assert.equal(normalisePhrase('  Less GREEN!! '), 'less green,');
  assert.equal(normalisePhrase('Auto-correct'), 'auto correct');
  assert.equal(normalisePhrase('0.4 darker'), '0.4 darker');
  assert.deepEqual(splitClauses('brighter and warmer, then less haze'), [['brighter'], ['warmer'], ['less', 'haze']]);
  assert.equal(normalisePhrase('l\u0435ss\u00a0green'), 'l\u0435ss green');
});
test('fuzz: 3000 random requests never throw, always give a valid plan or an input error, and always yield a valid edit state', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const words = [...new Set(LEXICON.flatMap(([p]) => p.split(' ')))].concat(['and', 'but', 'then', 'the', 'water', 'diver', '%', '20', '0.5', '1.5', 'a', 'bit', 'lot', ',', '.', 'remove', 'keep', '<script>', '\u0000', '\ud83d\ude00', 'ß', '\u202e']);
  for (let k = 0; k < 3000; k++) {
    const n = 1 + Math.floor(rnd() * 14);
    const t = Array.from({ length: n }, () => words[Math.floor(rnd() * words.length)]).join(rnd() < 0.2 ? '' : ' ');
    const r = parseRequest(t, { maskLabels: ['diver'] });
    if (!r.ok) { assert.ok(['E_EMPTY', 'E_TOO_LONG'].includes(r.code), `${t}: ${r.code}`); continue; }
    assert.ok(validateEditPlan(r.plan).ok);
    assert.ok(r.plan.ops.length <= 6);
    const a = applyPlan(ID, r.plan, { autoState: ID });
    assert.ok(validateEditState(a.state).ok, t);
    assert.equal(a.state.regions.length, 0, 'a request alone never adds a region');
  }
});
test('the plan validator is the gate: unknown intents and region phrases are rejected before anything is applied', () => {
  const bad = { v: 1, ops: [{ intent: 'remove_boat', amount: 'normal', target: 'global' }], clarify: null, unsupported: [] };
  assert.equal(validateEditPlan(bad).ok, false);
  assert.equal(applyPlan(ID, bad).invalid, true);
  assert.equal(validateEditPlan({ v: 1, ops: [{ intent: 'brighter', amount: 'normal', target: { region: 'x;y' } }], clarify: null, unsupported: [] }).ok, false);
  assert.equal(validateEditPlan({ v: 1, ops: [{ intent: 'dehaze_up', amount: 'normal', target: { region: 'water' } }], clarify: null, unsupported: [] }).ok, false);
  assert.equal(validateEditPlan({ v: 1, ops: Array.from({ length: 7 }, () => ({ intent: 'brighter', amount: 'normal', target: 'global' })), clarify: null, unsupported: [] }).ok, false);
  assert.equal(validateEditPlan({ v: 1, ops: [{ intent: 'brighter', amount: 1.5, target: 'global' }], clarify: null, unsupported: [] }).ok, false);
});
