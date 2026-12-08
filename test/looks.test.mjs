// Looks, set mode, adaptive fitting, consistency and reference matching (design 9.2, 9.3; AC-12, AC-13, AC-14; M5).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { makeScene, randomCase, underwater, mulberry32 } from '../scripts/lib/synth.mjs';
import { analyse, autoCorrectState, labStats, colourMatchFromStats } from '../src/pipeline/analyse.mjs';
import { renderImage } from '../src/pipeline/render.mjs';
import { createLook, lookToText, parseLookText, targetFromResult, fitLook, coordinateSearch, FIT_SUBSET, setConsistency, consistency, spread, descriptor, SAMPLED_PAIRS } from '../src/pipeline/looks.mjs';
import { identityState, setParam, validateEditState, cloneState, LOOK_MAX_BYTES, lookErrorMessage } from '../src/core/schema.mjs';
import { History } from '../src/ui/state.mjs';
import { ciede2000 } from '../src/core/colour.mjs';
const scene = makeScene(240, 160);
const hash = (o) => crypto.createHash('sha256').update(Buffer.from(o.data.buffer, o.data.byteOffset, o.data.length)).digest('hex');
const img = underwater(scene, randomCase(mulberry32(9500)));
const an = analyse(img);
const hero = renderImage(img, autoCorrectState(an), an);
const target = targetFromResult(hero, an.estimate);
test('AC-12: a saved look re-applied to the same image reproduces the output byte for byte (absolute and same-target)', () => {
  for (const mode of ['absolute', 'adaptive']) {
    const state = autoCorrectState(an);
    const look = createLook({ name: 'Reef look', state, mode, target });
    const text = lookToText(look);
    const back = parseLookText(text);
    assert.ok(back.ok, JSON.stringify(back.errors));
    assert.deepEqual(back.value, look);
    const a = fitLook(look, { proxy: img, analysis: an });
    const b = fitLook(back.value, { proxy: img, analysis: an });
    assert.equal(hash(renderImage(img, a.state, an)), hash(renderImage(img, b.state, an)), mode);
    if (mode === 'absolute') assert.equal(hash(renderImage(img, b.state, an)), hash(renderImage(img, state, an)));
  }
});
test('a look file keeps the edit state and never masks or regions', () => {
  const s = autoCorrectState(an);
  s.regions.push({ mask: 'm1', feather: 4, ops: { exposure: 0.4 } });
  const look = createLook({ name: 'x', state: s, mode: 'absolute', target: null });
  assert.deepEqual(look.state.regions, []);
  assert.ok(!lookToText(look).includes('m1'));
  const withCm = autoCorrectState(an);
  withCm.global.colour_match = { strength: 0.8, lab_scale: [1, 1, 1], lab_shift: [0, 0, 0] };
  assert.ok(createLook({ name: 'a', state: withCm, mode: 'absolute' }).state.global.colour_match);
  assert.equal(createLook({ name: 'a', state: withCm, mode: 'adaptive', target }).state.global.colour_match, null);
});
test('AC-12: bad look files are rejected with a specific message and change nothing', () => {
  const good = JSON.parse(lookToText(createLook({ name: 'ok', state: autoCorrectState(an), mode: 'adaptive', target })));
  const mutations = {
    'unknown top-level key': (l) => { l.extra = 1; },
    'unknown key in state': (l) => { l.state.global.sparkle = 1; },
    'wrong version': (l) => { l.v = 2; },
    'wrong format': (l) => { l.format = 'other'; },
    'state version': (l) => { l.state.v = 9; },
    'out-of-range number': (l) => { l.state.global.exposure = 3; },
    'not a number': (l) => { l.state.global.contrast = '0.2'; },
    'name too long': (l) => { l.name = 'x'.repeat(61); },
    'empty name': (l) => { l.name = '   '; },
    'bad date': (l) => { l.created = 'yesterday'; },
    'bad mode': (l) => { l.mode = 'fancy'; },
    'regions stored': (l) => { l.state.regions = [{ mask: 'a', feather: 0, ops: {} }]; },
    'depth requested': (l) => { l.state.use_depth = true; },
    'adaptive without target': (l) => { l.target = null; },
    'adaptive with colour match': (l) => { l.state.global.colour_match = { strength: 1, lab_scale: [1, 1, 1], lab_shift: [0, 0, 0] }; },
    'target out of range': (l) => { l.target.lab_mean[0] = 500; },
    'target unknown key': (l) => { l.target.junk = 1; },
    'missing key': (l) => { delete l.state.global.dehaze; },
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    const c = JSON.parse(JSON.stringify(good));
    mutate(c);
    const before = JSON.stringify(c);
    const r = parseLookText(JSON.stringify(c));
    assert.equal(r.ok, false, name);
    assert.ok(r.errors.length > 0 && r.errors[0].path && r.errors[0].message, `${name}: specific error`);
    assert.match(lookErrorMessage(r.errors), /^This look file was not applied: /);
    assert.equal(JSON.stringify(c), before, `${name}: input untouched`);
  }
  const big = JSON.stringify(good).replace('"ok"', `"ok", "pad": "${'x'.repeat(LOOK_MAX_BYTES)}"`);
  assert.ok(big.length > LOOK_MAX_BYTES);
  const r = parseLookText(big);
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].rule, 'size');
  assert.equal(parseLookText('not json').errors[0].rule, 'json');
  assert.equal(parseLookText('[]').ok, false);
  assert.equal(parseLookText(null).ok, false);
});
test('look file fuzz: random corruptions never throw and never pass when the structure is damaged', () => {
  const good = JSON.stringify(createLook({ name: 'ok', state: autoCorrectState(an), mode: 'adaptive', target }));
  let seed = 3;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  let accepted = 0;
  for (let k = 0; k < 2000; k++) {
    let t = good;
    const n = 1 + Math.floor(rnd() * 3);
    for (let j = 0; j < n; j++) {
      const i = Math.floor(rnd() * t.length);
      const op = rnd();
      t = op < 0.4 ? t.slice(0, i) + t.slice(i + 1 + Math.floor(rnd() * 5)) : op < 0.7 ? t.slice(0, i) + String.fromCharCode(32 + Math.floor(rnd() * 90)) + t.slice(i) : t.slice(0, i) + '9' + t.slice(i + 1);
    }
    const r = parseLookText(t);
    if (r.ok) { accepted++; assert.ok(validateEditState(r.value.state).ok, 'whatever is accepted is a valid look'); }
  }
  console.log(`look fuzz: ${accepted} of 2000 corrupted files still valid (cosmetic changes only)`);
});
test('coordinate search makes exactly passes x parameters x candidates calls and finds a known optimum', () => {
  let calls = 0;
  const best = { red_recovery: 0.7, wb_strength: 0.35, dehaze: 0.2, exposure: -0.4, saturation: 0.1 };
  const subset = FIT_SUBSET.map((p) => ({ ...p, start: p.min }));
  const r = coordinateSearch((v) => { calls++; return Object.keys(best).reduce((s, k) => s + (v[k] - best[k]) ** 2, 0); }, subset);
  assert.equal(calls, 3 * 5 * 7);
  assert.equal(r.evaluations, 105);
  for (const k of Object.keys(best)) assert.ok(Math.abs(r.values[k] - best[k]) < 0.06, `${k}: ${r.values[k]}`);
  const again = coordinateSearch((v) => Object.keys(best).reduce((s, k) => s + (v[k] - best[k]) ** 2, 0), subset);
  assert.deepEqual(again.values, r.values, 'deterministic');
});
function depthSet(n) {
  const items = [];
  for (let i = 0; i < n; i++) {
    const k = 0.8 + 0.04 * ((i * 7) % 11);
    const im = underwater(scene, { beta: [0.42 * k, 0.08 * k, 0.04 * k], B: [0.01 + 0.03 * (i % 3), 0.15 + 0.04 * (i % 4), 0.25 + 0.05 * (i % 5)], z0: 1.0 + i * 0.6, gz: 0.8, gx: 0.2 });
    items.push({ img: im, an: analyse(im) });
  }
  return items;
}
test('AC-13: on a synthetic multi-depth set of 10 images, "same target" lowers the colour spread by at least 30 percent', () => {
  const items = depthSet(10);
  const heroItem = items[3];
  const hs = autoCorrectState(heroItem.an);
  const t = targetFromResult(renderImage(heroItem.img, hs, heroItem.an), heroItem.an.estimate);
  const look = createLook({ name: 'hero', state: hs, mode: 'adaptive', target: t });
  const names = items.map((_, i) => `dive-${i + 1}`);
  const t0 = Date.now();
  const fits = items.map((it) => fitLook(look, { proxy: it.img, analysis: it.an }));
  const ms = Date.now() - t0;
  const after = items.map((it, i) => renderImage(it.img, fits[i].state, it.an));
  const rep = setConsistency(items.map((it) => it.img), after, names);
  const absolute = setConsistency(items.map((it) => it.img), items.map((it) => renderImage(it.img, hs, it.an)), names);
  console.log(`AC-13: spread before ${rep.before.spread.toFixed(2)}, same target ${rep.after.spread.toFixed(2)} (ratio ${rep.ratio.toFixed(2)}), same parameters ${absolute.after.spread.toFixed(2)}; fitting ${Math.round(ms / items.length)} ms per image`);
  assert.ok(rep.ratio <= 0.7, `ratio ${rep.ratio}`);
  assert.ok(rep.before.spread > 1);
  for (const f of fits) { assert.ok(validateEditState(f.state).ok); assert.equal(f.evaluations, 105); }
  assert.equal(rep.before.perImage.length, 10);
});
test('consistency report: spread, median distance and outliers (median plus 2 MAD), sampled pairs above 60 images', () => {
  const base = Array.from({ length: 12 }, (_, i) => [55 + (i % 3) * 0.4, 2 + (i % 4) * 0.3, -3 + (i % 2) * 0.4]);
  const set = base.concat([[75, 25, 20]]);
  const names = set.map((_, i) => `p${i}`);
  const c = consistency(set, names);
  assert.equal(c.perImage.filter((x) => x.outlier).length, 1);
  assert.equal(c.perImage[12].outlier, true);
  assert.ok(c.spread > spread(base).spread);
  assert.equal(c.pairs, 13 * 12 / 2);
  const tight = consistency(base.concat(base), names.concat(names));
  assert.equal(tight.perImage.filter((x) => x.outlier).length, 0, 'a tight set flags nothing');
  const many = Array.from({ length: 70 }, (_, i) => [50 + (i % 7), (i % 5) - 2, (i % 3) - 1]);
  const s1 = spread(many, 5), s2 = spread(many, 5);
  assert.equal(s1.pairs, SAMPLED_PAIRS);
  assert.equal(s1.spread, s2.spread, 'seeded sample is repeatable');
  assert.equal(spread([[50, 0, 0]]).spread, 0);
});
test('descriptor ignores clipped pixels and the outer 10 percent', () => {
  const w = 50, h = 50;
  const im = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  for (let i = 0; i < w * h; i++) { im.data[4 * i] = 120; im.data[4 * i + 1] = 130; im.data[4 * i + 2] = 140; im.data[4 * i + 3] = 255; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < 4 || x >= 46 || y < 4 || y >= 46) { const p = (y * w + x) * 4; im.data[p] = 255; im.data[p + 1] = 255; im.data[p + 2] = 255; }
  const d0 = descriptor(im);
  const plain = { ...im, data: Uint8ClampedArray.from(im.data) };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < 4 || x >= 46 || y < 4 || y >= 46) { const p = (y * w + x) * 4; plain.data[p] = 120; plain.data[p + 1] = 130; plain.data[p + 2] = 140; }
  assert.deepEqual(d0, descriptor(plain));
});
test('AC-14: reference matching puts the mean Lab a and b within 5 CIEDE2000 of the reference on 40 synthetic pairs', () => {
  const rng = mulberry32(8000);
  let ok = 0, n = 0, worst = 0;
  for (let k = 0; k < 20; k++) {
    const A = underwater(scene, randomCase(rng)), R = underwater(scene, randomCase(rng));
    const a = analyse(A), ar = analyse(R);
    for (const withAuto of [false, true]) {
      const s = withAuto ? autoCorrectState(a) : identityState();
      const base = renderImage(A, s, a);
      const rs = labStats(withAuto ? renderImage(R, autoCorrectState(ar), ar) : R);
      s.global.colour_match = colourMatchFromStats(labStats(base), rs, 0.8);
      assert.ok(validateEditState(s).ok, 'the match is an ordinary, valid parameter set');
      const out = labStats(renderImage(A, s, a));
      const d = ciede2000(50, out.mean[1], out.mean[2], 50, rs.mean[1], rs.mean[2]);
      worst = Math.max(worst, d); n++; if (d <= 5) ok++;
    }
  }
  console.log(`AC-14: ${ok}/${n} within 5, worst ${worst.toFixed(2)}`);
  assert.equal(ok, n);
});
test('AC-14: a strong colour difference is moved most of the way, and the match is reversible and undoable', () => {
  const A = underwater(scene, { beta: [0.5, 0.1, 0.05], B: [0.03, 0.25, 0.4], z0: 3, gz: 1, gx: 0.2 });
  const R = underwater(scene, { beta: [0.2, 0.06, 0.04], B: [0.02, 0.2, 0.3], z0: 1.2, gz: 0.4, gx: 0.1 });
  const a = analyse(A);
  const st = labStats(A), rs = labStats(R);
  const before = ciede2000(50, st.mean[1], st.mean[2], 50, rs.mean[1], rs.mean[2]);
  const s = identityState();
  const h = new History(s);
  h.set({ ...cloneState(s), global: { ...cloneState(s).global, colour_match: colourMatchFromStats(st, rs, 0.8) } });
  const out = labStats(renderImage(A, h.state, a));
  const after = ciede2000(50, out.mean[1], out.mean[2], 50, rs.mean[1], rs.mean[2]);
  console.log(`strong pair: distance to the reference mean ${before.toFixed(1)} -> ${after.toFixed(1)} at strength 0.8`);
  assert.ok(after < 0.35 * before + 1);
  h.undo();
  assert.equal(h.state.global.colour_match, null);
  assert.equal(hash(renderImage(A, h.state, a)), hash(A), 'undo returns the original picture');
  h.redo();
  assert.ok(h.state.global.colour_match);
  const s2 = setParam(h.state, 'saturation', 0.1);
  assert.ok(s2.global.colour_match && validateEditState(s2).ok, 'sliders still work with a match active');
});
