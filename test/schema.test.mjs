import test from 'node:test';
import assert from 'node:assert/strict';
import { identityState, validateEditState, assertValid, setParam, getParam, isIdentity, PARAMS, cloneState, paramById } from '../src/core/schema.mjs';
import { mulberry32 } from '../scripts/lib/synth.mjs';

test('identity state is valid, all zero, and every PARAM path resolves to its default', () => {
  const s = identityState();
  assert.equal(validateEditState(s).ok, true);
  assert.equal(isIdentity(s), true);
  for (const p of PARAMS) assert.equal(getParam(s, p.id), p.def, p.id);
  assert.equal(new Set(PARAMS.map((p) => p.id)).size, PARAMS.length);
});

test('setParam clamps, snaps to the step grid, ignores NaN, and never mutates', () => {
  const s = identityState();
  assert.equal(getParam(setParam(s, 'contrast', 5), 'contrast'), 1);
  assert.equal(getParam(setParam(s, 'contrast', -5), 'contrast'), -1);
  assert.equal(getParam(setParam(s, 'dehaze', 0.123456), 'dehaze'), 0.12);
  assert.equal(getParam(setParam(s, 'contrast', NaN), 'contrast'), 0);
  assert.equal(getParam(setParam(s, 'levels_clip_low', 0.0504), 'levels_clip_low'), 0.05);
  assert.equal(isIdentity(s), true);
  assert.throws(() => setParam(s, 'nope', 1), /unknown parameter/);
  for (const p of PARAMS) assert.equal(validateEditState(setParam(s, p.id, p.max)).ok, true, p.id);
  for (const p of PARAMS) assert.equal(validateEditState(setParam(s, p.id, p.min)).ok, true, p.id);
});

test('mutations of a valid state are rejected with a path and a rule', () => {
  const bad = [
    (s) => { s.extra = 1; },
    (s) => { s.v = 2; },
    (s) => { delete s.global; },
    (s) => { s.global.contrast = 1.0001; },
    (s) => { s.global.exposure = Infinity; },
    (s) => { s.global.dehaze = '0.5'; },
    (s) => { s.global.white_balance.extra = 0; },
    (s) => { s.global.levels.clip_high = 0.06; },
    (s) => { s.global.colour_match = { strength: 2, lab_scale: [1, 1, 1], lab_shift: [0, 0, 0] }; },
    (s) => { s.global.colour_match = { strength: 1, lab_scale: [1, 1], lab_shift: [0, 0, 0] }; },
    (s) => { s.regions = Array.from({ length: 9 }, () => ({ mask: 'a', feather: 0, ops: {} })); },
    (s) => { s.regions = [{ mask: 'A B', feather: 0, ops: {} }]; },
    (s) => { s.regions = [{ mask: 'a', feather: 65, ops: {} }]; },
    (s) => { s.regions = [{ mask: 'a', feather: 0, ops: { dehaze: 0.1 } }]; },
    (s) => { s.use_depth = 1; },
  ];
  for (const m of bad) {
    const s = cloneState(identityState());
    m(s);
    const r = validateEditState(s);
    assert.equal(r.ok, false, m.toString());
    assert.ok(r.errors.length > 0 && r.errors[0].path && r.errors[0].rule);
  }
  const good = cloneState(identityState());
  good.regions = [{ mask: 'water-1', feather: 8, ops: { exposure: 0.5, temp: -0.2 } }];
  good.global.colour_match = { strength: 0.8, lab_scale: [1, 1.2, 0.9], lab_shift: [0, 5, -5] };
  assert.equal(validateEditState(good).ok, true);
});

// Fuzz: random structures near the schema. Nothing invalid may be accepted and nothing may throw.
test('fuzz: 10000 random objects, zero accepted invalid, zero exceptions', () => {
  const rnd = mulberry32(99);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const weird = () => pick([null, undefined, NaN, Infinity, -Infinity, '0', '', [], {}, [1], { a: 1 }, true, false, 1e308, -1e308, 0, 1, -1, 0.5, 'x'.repeat(100), Symbol.iterator.toString()]);
  const randomValue = (depth) => {
    const r = rnd();
    if (depth > 3 || r < 0.5) return weird();
    if (r < 0.7) return Array.from({ length: Math.floor(rnd() * 4) }, () => randomValue(depth + 1));
    const o = {};
    for (let i = 0; i < Math.floor(rnd() * 5); i++) o[pick(['v', 'global', 'regions', 'use_depth', 'red_recovery', 'strength', '__proto__', 'constructor', 'x'])] = randomValue(depth + 1);
    return o;
  };
  let accepted = 0;
  for (let i = 0; i < 10000; i++) {
    let x;
    if (i % 2 === 0) x = randomValue(0);
    else { // a valid state with one random corruption
      x = cloneState(identityState());
      const p = pick(PARAMS);
      let o = x;
      for (let k = 0; k < p.path.length - 1; k++) o = o[p.path[k]];
      o[p.path[p.path.length - 1]] = weird();
    }
    let r;
    assert.doesNotThrow(() => { r = validateEditState(x); });
    if (r.ok) {
      accepted++;
      // anything accepted must really be valid: all numbers finite and in range
      for (const p of PARAMS) { const v = getParam(r.value, p.id); assert.ok(Number.isFinite(v) && v >= p.min && v <= p.max); }
    }
  }
  assert.ok(accepted < 10000);
  const err = (() => { try { assertValid({}); } catch (e) { return e; } })();
  assert.equal(err.code, 'E_SCHEMA');
  assert.equal(paramById('dehaze').max, 1);
});
