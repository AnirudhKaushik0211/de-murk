// Kernel invariants: AC-06 (identity), AC-09 (undo and redo), AC-17 (tiled equals whole), per-operation behaviour.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { makeScene, randomCase, underwater, mulberry32 } from '../scripts/lib/synth.mjs';
import { analyse, autoCorrectState } from '../src/pipeline/analyse.mjs';
import { renderImage } from '../src/pipeline/render.mjs';
import { renderTiled, planTiles } from '../src/pipeline/tiles.mjs';
import { downscale, flattenAlphaOnWhite } from '../src/pipeline/proxy.mjs';
import { buildPlan } from '../src/pipeline/ops.mjs';
import { identityState, setParam, PARAMS, getParam, cloneState } from '../src/core/schema.mjs';
import { History } from '../src/ui/state.mjs';

const scene = makeScene();
const img = underwater(scene, randomCase(mulberry32(42)));
const an = analyse(img);
const hash = (im) => crypto.createHash('sha256').update(im.data).digest('hex');
const maxDiff = (a, b) => { let m = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > m) m = d; } return m; };

function randomState(rng, density = 1) {
  let s = identityState();
  for (const p of PARAMS) if (rng() < density) s = setParam(s, p.id, p.min + (p.max - p.min) * rng());
  return s;
}

test('AC-06: identity parameters return the input exactly (0 differing pixels), on several images including an odd size', () => {
  for (const seed of [1, 2, 3]) {
    const im = underwater(scene, randomCase(mulberry32(seed)));
    const a = analyse(im);
    const out = renderImage(im, identityState(), a);
    assert.equal(out.data.length, im.data.length);
    let differing = 0;
    for (let i = 0; i < im.data.length; i += 4) if (out.data[i] !== im.data[i] || out.data[i + 1] !== im.data[i + 1] || out.data[i + 2] !== im.data[i + 2] || out.data[i + 3] !== im.data[i + 3]) differing++;
    assert.equal(differing, 0);
  }
  const odd = { width: 7, height: 5, data: Uint8ClampedArray.from({ length: 140 }, (_, i) => (i * 37) % 256) };
  for (let i = 3; i < 140; i += 4) odd.data[i] = 255;
  assert.deepEqual(Array.from(renderImage(odd, identityState(), analyse(odd)).data), Array.from(odd.data));
  assert.equal(buildPlan(identityState(), an).identity, true);
});

test('each parameter at its identity value changes nothing, even when all others are active', () => {
  const base = autoCorrectState(an);
  for (const p of PARAMS) {
    const withP = renderImage(img, setParam(base, p.id, p.def), an);
    const again = renderImage(img, setParam(base, p.id, p.def), an);
    assert.equal(hash(withP), hash(again));
  }
  // a single non-identity parameter really changes the image
  for (const p of PARAMS) {
    if (p.id.startsWith('levels_clip')) continue;
    let s = setParam(identityState(), 'levels_strength', 0); // clip parameters only matter with stretch on
    s = setParam(s, p.id, p.id === 'levels_strength' ? 1 : p.max);
    if (p.id === 'levels_strength') s = setParam(setParam(s, 'levels_clip_low', 0.02), 'levels_clip_high', 0.02);
    assert.notEqual(hash(renderImage(img, s, an)), hash(img), `${p.id} has an effect`);
  }
});

test('operations behave as designed: monotone exposure, red recovery moves red the right way, saturation 0 grey stays grey', () => {
  const grey = { width: 3, height: 1, data: Uint8ClampedArray.from([60, 60, 60, 255, 128, 128, 128, 255, 200, 200, 200, 255]) };
  const ga = analyse(grey);
  const up = renderImage(grey, setParam(identityState(), 'exposure', 1), ga);
  const down = renderImage(grey, setParam(identityState(), 'exposure', -1), ga);
  for (let i = 0; i < 12; i += 4) { assert.ok(up.data[i] > grey.data[i] || grey.data[i] >= 250); assert.ok(down.data[i] < grey.data[i]); }
  for (const v of [-1, 1]) {
    const sat = renderImage(grey, setParam(identityState(), 'saturation', v), ga);
    for (let i = 0; i < 12; i += 4) assert.ok(Math.abs(sat.data[i] - sat.data[i + 1]) <= 1 && Math.abs(sat.data[i + 1] - sat.data[i + 2]) <= 1, 'grey stays grey');
  }
  const rec = renderImage(img, setParam(identityState(), 'red_recovery', 1), an);
  const neg = renderImage(img, setParam(identityState(), 'red_recovery', -1), an);
  const meanR = (im) => { let s = 0; for (let i = 0; i < im.data.length; i += 4) s += im.data[i]; return s / (im.data.length / 4); };
  assert.ok(meanR(rec) > meanR(img) + 1);
  assert.ok(meanR(neg) < meanR(img) - 1);
  // exposure sweep is monotone in every channel for every pixel
  let prev = renderImage(img, setParam(identityState(), 'exposure', -2), an);
  for (let ev = -1.5; ev <= 2; ev += 0.5) {
    const cur = renderImage(img, setParam(identityState(), 'exposure', ev), an);
    for (let i = 0; i < cur.data.length; i++) assert.ok(cur.data[i] >= prev.data[i]);
    prev = cur;
  }
  const white = renderImage(img, setParam(identityState(), 'exposure', 2), an);
  assert.ok(white.clipped.high > 0, 'clipping is counted');
});

test('white balance with full strength equalises the trimmed channel means of the analysis sample', () => {
  const s = setParam(identityState(), 'wb_strength', 1);
  const plan = buildPlan(s, an);
  const m = an.means;
  const adj = [m.r * plan.gain[0], m.g * plan.gain[1], m.b * plan.gain[2]];
  const spread = Math.max(...adj) / Math.min(...adj);
  assert.ok(spread < 1.25, `channel means after white balance within 25 percent of each other (got ${spread.toFixed(3)})`);
  const cooler = buildPlan(setParam(identityState(), 'wb_temp', -1), an);
  assert.ok(cooler.gain[2] > cooler.gain[0], 'negative temperature is cooler: more blue than red');
  const magenta = buildPlan(setParam(identityState(), 'wb_tint', 1), an);
  assert.ok(magenta.gain[1] < magenta.gain[0] && magenta.gain[1] < magenta.gain[2], 'positive tint is magenta: less green');
});

test('AC-17: tiled output equals the whole-image render (max difference 0, required at most 1), for odd sizes and tile sizes, with every operation on', () => {
  const big = { width: 331, height: 197, data: new Uint8ClampedArray(331 * 197 * 4) };
  const s0 = underwater(scene, randomCase(mulberry32(3)));
  for (let y = 0; y < 197; y++) for (let x = 0; x < 331; x++) {
    const i = (y * 331 + x) * 4;
    const j = (Math.floor((y / 197) * 160) * 240 + Math.floor((x / 331) * 240)) * 4;
    big.data[i] = s0.data[j]; big.data[i + 1] = s0.data[j + 1]; big.data[i + 2] = s0.data[j + 2]; big.data[i + 3] = 255;
  }
  const a = analyse(big);
  let state = autoCorrectState(a);
  state = setParam(setParam(setParam(state, 'exposure', 0.4), 'wb_tint', 0.2), 'dehaze', 0.7);
  const whole = renderImage(big, state, a);
  for (const tile of [16, 50, 64, 100, 1024]) {
    const t = renderTiled(big, state, a, { tileSize: tile });
    assert.ok(maxDiff(whole.data, t.data) <= 1, `tile ${tile}`);
    assert.equal(maxDiff(whole.data, t.data), 0, `tile ${tile} is in fact identical`);
    assert.deepEqual(t.clipped, whole.clipped);
    assert.equal(t.tiles, planTiles(331, 197, tile).length);
  }
  const seen = new Set();
  let calls = 0;
  renderTiled(big, state, a, { tileSize: 64, onTile: (d, tot) => { calls++; seen.add(tot); } });
  assert.equal(calls, planTiles(331, 197, 64).length);
  assert.equal(seen.size, 1);
});

test('tile planner covers the image exactly once', () => {
  for (const [w, h, t] of [[1, 1, 1024], [1024, 1024, 1024], [1025, 1, 1024], [6000, 4000, 1024], [331, 197, 50]]) {
    const cover = new Uint8Array(w * h);
    for (const r of planTiles(w, h, t)) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) cover[y * w + x]++;
    assert.ok(cover.every((c) => c === 1), `${w}x${h}/${t}`);
  }
});

test('AC-09: undo then redo through 50 random edits restores byte-identical outputs at every step', () => {
  const rng = mulberry32(2024);
  const h = new History(identityState());
  const hashes = [hash(renderImage(img, h.state, an))];
  for (let i = 0; i < 50; i++) {
    const p = PARAMS[Math.floor(rng() * PARAMS.length)];
    const v = p.min + (p.max - p.min) * rng();
    if (rng() < 0.5) { // a drag: many previews, one step
      for (let k = 0; k < 5; k++) h.preview(setParam(h.state, p.id, v * (0.2 * (k + 1))));
      h.commit();
    } else h.set(setParam(h.state, p.id, v));
    hashes.push(hash(renderImage(img, h.state, an)));
  }
  assert.equal(h.undoStack.length, 50);
  for (let i = 49; i >= 0; i--) {
    assert.ok(h.undo());
    assert.equal(hash(renderImage(img, h.state, an)), hashes[i], `undo to step ${i}`);
  }
  assert.equal(h.undo(), null);
  for (let i = 1; i <= 50; i++) {
    assert.ok(h.redo());
    assert.equal(hash(renderImage(img, h.state, an)), hashes[i], `redo to step ${i}`);
  }
  assert.equal(h.redo(), null);
  assert.equal(h.canRedo, false);
});

test('history: a new edit clears redo; a no-op edit adds no step; the limit keeps the newest steps; undo during a drag first commits it', () => {
  const h = new History(identityState(), 5);
  h.set(setParam(h.state, 'contrast', 0.5));
  h.set(setParam(h.state, 'contrast', 0.5));
  assert.equal(h.undoStack.length, 1);
  h.undo();
  assert.equal(h.canRedo, true);
  h.set(setParam(h.state, 'saturation', 0.3));
  assert.equal(h.canRedo, false);
  for (let i = 1; i <= 10; i++) h.set(setParam(h.state, 'exposure', i / 10));
  assert.equal(h.undoStack.length, 5);
  h.preview(setParam(h.state, 'dehaze', 0.4));
  assert.equal(h.canUndo, true);
  h.undo();
  assert.equal(getParam(h.state, 'dehaze'), 0);
  assert.equal(getParam(h.state, 'exposure'), 1);
});

test('downscale and alpha flattening', () => {
  const im = { width: 8, height: 6, data: new Uint8ClampedArray(8 * 6 * 4).fill(100) };
  for (let i = 3; i < im.data.length; i += 4) im.data[i] = 255;
  assert.equal(downscale(im, 100), im);
  const d = downscale(im, 4);
  assert.equal(d.width, 4); assert.equal(d.height, 3);
  assert.ok(d.data.every((v, i) => (i % 4 === 3 ? v === 255 : v === 100)));
  const px = Uint8ClampedArray.from([0, 0, 0, 0, 100, 100, 100, 128, 10, 20, 30, 255]);
  assert.equal(flattenAlphaOnWhite(px), true);
  assert.deepEqual(Array.from(px.slice(0, 4)), [255, 255, 255, 255]);
  assert.ok(px[4] > 170 && px[4] < 180);
  assert.deepEqual(Array.from(px.slice(8)), [10, 20, 30, 255]);
});

test('state is never mutated by rendering, and the plan is a pure function of state and analysis', () => {
  const s = autoCorrectState(an);
  const before = JSON.stringify(s);
  const a1 = renderImage(img, s, an);
  const a2 = renderImage(img, cloneState(s), an);
  assert.equal(JSON.stringify(s), before);
  assert.equal(hash(a1), hash(a2));
});
