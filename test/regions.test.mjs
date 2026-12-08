// Region edits and colour match in the render (design 7 steps 7 and 9, 9.1, 9.2, 10; M4 and M5): where an edit applies, how feathering changes the
// boundary, that tiles equal the whole image, and that the provenance map stays all zero (AC-11, AC-16, AC-17, AC-06).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { makeScene, randomCase, underwater, mulberry32, makeLarge } from '../scripts/lib/synth.mjs';
import { analyse, autoCorrectState } from '../src/pipeline/analyse.mjs';
import { renderImage } from '../src/pipeline/render.mjs';
import { renderTiled } from '../src/pipeline/tiles.mjs';
import { buildPlan } from '../src/pipeline/ops.mjs';
import { identityState, setParam, cloneState, validateEditState } from '../src/core/schema.mjs';
import { makeMaskData, fillRect, MaskStore } from '../src/pipeline/masks.mjs';
const scene = makeScene(240, 160);
const rng = mulberry32(9100);
const img = underwater(scene, randomCase(rng));
const an = analyse(img);
const W = img.width, H = img.height;
const hash = (o) => crypto.createHash('sha256').update(Buffer.from(o.data.buffer, o.data.byteOffset, o.data.length)).digest('hex');
function storeWithRect(x0, y0, x1, y1) {
  const st = new MaskStore(W, H);
  const m = st.create({ label: 'box' });
  st.edit(m.id, (d) => fillRect(d, W, H, x0, y0, x1, y1));
  return { st, id: m.id };
}
const withRegion = (id, ops, feather = 0, base = identityState()) => { const s = cloneState(base); s.regions.push({ mask: id, feather, ops }); return s; };
test('a region edit changes only the masked area (feather 0), and leaves the rest byte-identical to the global render', () => {
  const { st, id } = storeWithRect(60, 40, 140, 100);
  const base = setParam(identityState(), 'contrast', 0.2);
  const plain = renderImage(img, base, an);
  const edited = renderImage(img, withRegion(id, { exposure: 1 }, 0, base), an, null, st);
  let outsideDiff = 0, insideBrighter = 0, insideCount = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = (y * W + x) * 4;
    const inside = x >= 60 && x < 140 && y >= 40 && y < 100;
    const d = edited.data[p] + edited.data[p + 1] + edited.data[p + 2] - plain.data[p] - plain.data[p + 1] - plain.data[p + 2];
    if (inside) { insideCount++; if (d > 0) insideBrighter++; } else if (d !== 0) outsideDiff++;
  }
  assert.equal(outsideDiff, 0, 'pixels outside the mask are unchanged');
  assert.ok(insideBrighter > 0.9 * insideCount, `${insideBrighter}/${insideCount} masked pixels got brighter`);
});
test('AC-16: feathering changes the edit boundary and nothing deep inside or far outside', () => {
  const { st, id } = storeWithRect(80, 50, 160, 110);
  const hard = renderImage(img, withRegion(id, { saturation: 0.8, exposure: 0.8 }, 0), an, null, st);
  const soft = renderImage(img, withRegion(id, { saturation: 0.8, exposure: 0.8 }, 30), an, null, st);
  const at = (o, x, y) => { const p = (y * W + x) * 4; return [o.data[p], o.data[p + 1], o.data[p + 2]]; };
  assert.notDeepEqual(at(hard, 79, 80), at(soft, 79, 80), 'a pixel just outside the edge differs');
  assert.notDeepEqual(at(hard, 81, 80), at(soft, 81, 80), 'a pixel just inside the edge differs');
  assert.deepEqual(at(hard, 120, 80), at(soft, 120, 80), 'deep inside is the same');
  assert.deepEqual(at(hard, 5, 5), at(soft, 5, 5), 'far outside is the same');
});
test('all six region operations have an effect inside the mask only; zero ops is the identity', () => {
  const { st, id } = storeWithRect(20, 20, 200, 130);
  const src = renderImage(img, identityState(), an);
  assert.equal(hash(src), hash(img), 'identity render');
  assert.equal(hash(renderImage(img, withRegion(id, {}), an, null, st)), hash(img), 'region with no ops changes nothing');
  assert.equal(hash(renderImage(img, withRegion(id, { exposure: 0, contrast: 0 }), an, null, st)), hash(img), 'region with zero ops changes nothing');
  for (const [op, v] of [['exposure', 0.7], ['contrast', 0.6], ['saturation', 0.7], ['temp', 0.6], ['tint', 0.6], ['red_recovery', 0.8]]) {
    const out = renderImage(img, withRegion(id, { [op]: v }), an, null, st);
    assert.notEqual(hash(out), hash(img), `${op} changes the picture`);
    for (const [x, y] of [[2, 2], [230, 150], [2, 150]]) { const p = (y * W + x) * 4; assert.deepEqual(Array.from(out.data.subarray(p, p + 3)), Array.from(img.data.subarray(p, p + 3)), `${op} leaves a corner alone`); }
  }
});
test('regions apply in list order on top of the global result', () => {
  const { st, id } = storeWithRect(0, 0, W, H);
  const a = cloneState(identityState());
  a.regions.push({ mask: id, feather: 0, ops: { exposure: 1 } }, { mask: id, feather: 0, ops: { contrast: 0.5 } });
  const b = cloneState(identityState());
  b.regions.push({ mask: id, feather: 0, ops: { contrast: 0.5 } }, { mask: id, feather: 0, ops: { exposure: 1 } });
  assert.notEqual(hash(renderImage(img, a, an, null, st)), hash(renderImage(img, b, an, null, st)));
});
test('a region that names a missing mask is refused with a clear error, not rendered', () => {
  assert.throws(() => buildPlan(withRegion('nope', { exposure: 0.5 }), an, new Map()), (e) => e.code === 'E_STATE');
  assert.throws(() => buildPlan(withRegion('nope', { exposure: 0.5 }), an), (e) => e.code === 'E_STATE');
});
test('use_depth without a depth fit falls back to the Lite estimate (M8 implements the depth path; test/depth.test.mjs covers the fit)', () => {
  const s = identityState(); s.use_depth = true;
  const p = buildPlan(s, an);
  assert.equal(p.depthUsed, false);
  assert.equal(p.tmapRgb, null);
  assert.equal(hash(renderImage(img, s, an)), hash(img));
});
test('colour match: moves colours, strength 0 is the identity, and it needs no mask', () => {
  const s = identityState();
  s.global.colour_match = { strength: 0, lab_scale: [1.2, 1.1, 0.9], lab_shift: [3, 5, -4] };
  assert.equal(hash(renderImage(img, s, an)), hash(img), 'strength 0');
  s.global.colour_match = { strength: 0.8, lab_scale: [1.2, 1.1, 0.9], lab_shift: [3, 5, -4] };
  assert.notEqual(hash(renderImage(img, s, an)), hash(img));
  s.global.colour_match = { strength: 0.8, lab_scale: [1, 1, 1], lab_shift: [0, 0, 0] };
  const same = renderImage(img, s, an);
  let max = 0;
  for (let i = 0; i < same.data.length; i++) max = Math.max(max, Math.abs(same.data[i] - img.data[i]));
  assert.ok(max <= 1, `scale 1 and shift 0 leaves the picture alone within 1 code (max ${max})`);
});
test('AC-17 with regions and colour match: tiled output equals the whole-image render for several tile sizes', () => {
  const big = makeLarge(400, 300, randomCase(mulberry32(9200)));
  const a = analyse(big);
  const st = new MaskStore(big.width, big.height);
  const m = st.create({ label: 'blob' });
  st.edit(m.id, (d) => { fillRect(d, big.width, big.height, 90, 60, 300, 230); });
  const s = autoCorrectState(a);
  s.global.colour_match = { strength: 0.7, lab_scale: [1.1, 0.9, 1.2], lab_shift: [2, -3, 4] };
  s.regions.push({ mask: m.id, feather: 25, ops: { exposure: 0.5, saturation: 0.4, temp: 0.2, tint: -0.1, red_recovery: 0.3, contrast: 0.2 } });
  const whole = renderImage(big, s, a, null, st);
  for (const tile of [16, 100, 256, 1024]) {
    const t = renderTiled(big, s, a, { tileSize: tile, masks: st });
    let max = 0;
    for (let i = 0; i < whole.data.length; i++) max = Math.max(max, Math.abs(whole.data[i] - t.data[i]));
    assert.equal(max, 0, `tile ${tile}`);
  }
});
test('AC-11 property: the provenance map is all zero for random states with regions and colour match', () => {
  const r = mulberry32(9300);
  const st = new MaskStore(W, H);
  const m = st.create({ label: 'rand' });
  st.edit(m.id, (d) => fillRect(d, W, H, 30, 20, 150, 120));
  const u = (a, b) => a + (b - a) * r();
  for (let k = 0; k < 30; k++) {
    let s = identityState();
    for (const [id, a, b] of [['red_recovery', -1, 1], ['wb_strength', 0, 1], ['wb_temp', -1, 1], ['wb_tint', -1, 1], ['levels_strength', 0, 1], ['dehaze', 0, 1], ['exposure', -2, 2], ['contrast', -1, 1], ['saturation', -1, 1]]) if (r() < 0.6) s = setParam(s, id, u(a, b));
    if (r() < 0.5) s.global.colour_match = { strength: u(0, 1), lab_scale: [u(0.5, 2), u(0.5, 2), u(0.5, 2)], lab_shift: [u(-50, 50), u(-60, 60), u(-60, 60)] };
    if (r() < 0.7) s.regions.push({ mask: m.id, feather: Math.floor(u(0, 64)), ops: { exposure: u(-2, 2), saturation: u(-1, 1), temp: u(-1, 1) } });
    assert.ok(validateEditState(s).ok);
    const out = renderImage(img, s, an, null, st);
    assert.equal(out.provenance.length, W * H);
    assert.ok(out.provenance.every((v) => v === 0), 'provenance all zero');
  }
});
test('mask data is never required when the state has no regions', () => {
  assert.equal(hash(renderImage(img, identityState(), an)), hash(img));
  assert.ok(makeMaskData(4, 4).length === 16);
});
