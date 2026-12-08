// Generative mode (M9; FR-41, FR-50, design 10, AC-23, AC-24): the square around the mask, the mask in that square, the blend that touches only the mask,
// the provenance map, the change-report wording, the mask-size refusal, the LaMa tensor layout, the propose_removal command, and the import isolation.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { maskBounds, planWindow, windowImage, windowMask, blendWindow, provenanceAt, growBinary, GEN_SIDE, MAX_MASK_FRACTION } from '../src/pipeline/inpaint-geom.mjs';
import { toTensors, planarToRgb, SIDE } from '../src/generative/lama.mjs';
import { computeReport, FAITHFUL_TEXT, generatedStatement } from '../src/pipeline/report.mjs';
import { applyPlan } from '../src/lang/plan.mjs';
import { identityState } from '../src/core/schema.mjs';
import { checkImports } from '../scripts/check-imports.mjs';
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const img = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; const [r, g, b] = f(x, y); d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255; } return { width: w, height: h, data: d }; };
test('the square is about twice the mask, inside the photo, and a mask too big for one fill is refused', () => {
  const win = planWindow({ x0: 900, y0: 100, x1: 1000, y1: 180 }, 1200, 800);
  assert.equal(win.s, 256); // 2 x 100 is under the 256 floor
  assert.ok(win.x >= 0 && win.y >= 0 && win.x + win.s <= 1200 && win.y + win.s <= 800);
  assert.ok(win.x <= 900 && win.x + win.s >= 1000);
  const big = planWindow({ x0: 100, y0: 100, x1: 500, y1: 400 }, 1200, 800);
  assert.equal(big.s, 800);
  assert.throws(() => planWindow({ x0: 0, y0: 0, x1: 790, y1: 100 }, 1200, 800), (e) => e.code === 'E_MASK_TOO_LARGE');
  assert.equal(MAX_MASK_FRACTION, 0.25);
});
test('windowImage gives the square at 512 x 512 (box average when larger, bilinear when smaller); windowMask follows it and is grown', () => {
  const full = img(1200, 800, (x, y) => [x % 256, y % 256, 77]);
  const a = windowImage(full, { x: 0, y: 0, s: 1024 });
  assert.equal(a.length, GEN_SIDE * GEN_SIDE * 3);
  assert.equal(a[2], 77);
  const b = windowImage(full, { x: 100, y: 100, s: 256 });
  assert.equal(b[(0 * 512 + 0) * 3 + 2], 77);
  const mw = 600, mh = 400, mask = new Uint8Array(mw * mh);
  for (let y = 100; y < 120; y++) for (let x = 300; x < 320; x++) mask[y * mw + x] = 255;
  const win = { x: 400, y: 0, s: 512 };
  const m = windowMask(mask, mw, mh, 1200, 800, win);
  let n = 0; for (const v of m) n += v;
  assert.ok(n > 40 * 40 && n < 60 * 60, `grown mask has ${n} pixels`);
  assert.deepEqual([...growBinary(Uint8Array.from([0, 0, 1, 0, 0]), 5, 1, 1)], [0, 1, 1, 1, 0]);
});
test('the blend changes pixels only inside the grown mask (plus its soft edge), and every pixel it marks as generated was changed', () => {
  const full = img(800, 600, () => [10, 20, 30]);
  const before = new Uint8ClampedArray(full.data);
  const win = { x: 100, y: 50, s: 512 };
  const m = new Uint8Array(512 * 512); for (let y = 200; y < 260; y++) for (let x = 200; x < 300; x++) m[y * 512 + x] = 1;
  const out = new Uint8Array(512 * 512 * 3).fill(200);
  const gen = new Uint8Array(800 * 600);
  const r = blendWindow(full, win, out, m, gen);
  assert.ok(r.newlyGenerated >= 0.9 * 60 * 100 && r.changed >= r.newlyGenerated, JSON.stringify(r));
  for (let y = 0; y < 600; y++) for (let x = 0; x < 800; x++) {
    const o = (y * 800 + x) * 4;
    const inside = x >= 100 + 200 - 3 && x < 100 + 300 + 3 && y >= 50 + 200 - 3 && y < 50 + 260 + 3;
    if (!inside) assert.equal(full.data[o], before[o], `pixel ${x},${y} changed outside the mask`);
    if (gen[y * 800 + x]) assert.notEqual(full.data[o], before[o]);
  }
  const small = provenanceAt(gen, 800, 600, 400, 300);
  let k = 0; for (const v of small) k += v;
  assert.ok(Math.abs(k * 4 - r.newlyGenerated) < r.newlyGenerated * 0.1);
  assert.deepEqual(maskBounds(Uint8Array.from([0, 255, 0, 0]), 2, 2), { x0: 1, y0: 0, x1: 2, y1: 1, count: 1 });
  assert.equal(maskBounds(new Uint8Array(4), 2, 2), null);
});
test('the change report states the faithful text with no generated pixels and names the regions with their area otherwise', () => {
  const p = img(16, 16, () => [50, 60, 70]);
  const none = computeReport({ p0: p, p1: p, provenance: new Uint8Array(256), state: identityState() });
  assert.equal(none.provenance.generatedFraction, 0);
  assert.equal(none.provenance.statement, FAITHFUL_TEXT);
  const prov = new Uint8Array(256); prov.fill(1, 0, 64);
  const regions = [{ x: 0, y: 0, width: 8, height: 8, areaPercent: 25 }];
  const some = computeReport({ p0: p, p1: p, provenance: prov, state: identityState(), generated: regions });
  assert.equal(some.provenance.generatedFraction, 0.25);
  assert.deepEqual(some.provenance.regions, regions);
  assert.match(some.provenance.statement, /region 1 \(8 by 8 pixels at 0, 0; 25\.0 % of the photo\)/);
  assert.match(generatedStatement([]), /plausible, not true/);
});
test('LaMa tensors: image planar 0..1, mask 0/1, output 0..255 back to interleaved RGB; a NaN answer is refused', () => {
  const rgb = new Uint8Array(SIDE * SIDE * 3); rgb[0] = 255; rgb[1] = 51; rgb[2] = 0;
  const mask = new Uint8Array(SIDE * SIDE); mask[0] = 1;
  const t = toTensors(rgb, mask);
  assert.equal(t.image[0], 1); assert.ok(Math.abs(t.image[SIDE * SIDE] - 0.2) < 1e-6); assert.equal(t.mask[0], 1); assert.equal(t.mask[1], 0);
  const planar = new Float32Array(3 * SIDE * SIDE); planar[0] = 300; planar[SIDE * SIDE] = 12.4; planar[2 * SIDE * SIDE] = -5;
  assert.deepEqual([...planarToRgb(planar).subarray(0, 3)], [255, 12, 0]);
  planar[5] = NaN;
  assert.throws(() => planarToRgb(planar));
  assert.throws(() => toTensors(new Uint8Array(3), mask));
});
test('propose_removal opens the generative mode only when it is installed, and never changes a slider', () => {
  const st = identityState();
  const p = { v: 1, ops: [{ intent: 'propose_removal', amount: 'normal', target: 'global' }], clarify: null, unsupported: [] };
  const without = applyPlan(st, p, {});
  assert.equal(without.changed, false); assert.equal(without.commands.length, 0); assert.match(without.notes[0], /not available/);
  const withIt = applyPlan(st, p, { removal: true });
  assert.equal(withIt.changed, false); assert.deepEqual(withIt.commands, [{ intent: 'propose_removal' }]);
});
test('AC-24: only generative/ and ui/view-generative.mjs import generative/; every worker entry starts with the lockdown; the real tree passes', () => {
  assert.deepEqual(checkImports(SRC), []);
});
