// Masks (design 9.1, M4): drawing tools, feathering, the store with its history, and the rough water heuristic on a synthetic scene.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeMaskData, fillRect, fillEllipse, brushStroke, invertMask, growMask, shrinkMask, featherMask, sampleAt, applyShape, maskCoverage, MaskStore, estimateWaterMask, checkLabel, MAX_MASKS } from '../src/pipeline/masks.mjs';
import { analyse } from '../src/pipeline/analyse.mjs';
const W = 100, H = 80;
const count = (d) => d.reduce((s, v) => s + (v >= 128 ? 1 : 0), 0);
test('rectangle and ellipse cover the expected area; erase removes it', () => {
  const d = makeMaskData(W, H);
  fillRect(d, W, H, 10, 10, 30, 20);
  assert.equal(count(d), 200);
  fillRect(d, W, H, 10, 10, 20, 20, false);
  assert.equal(count(d), 100);
  const e = makeMaskData(W, H);
  fillEllipse(e, W, H, 50, 40, 20, 10);
  const area = count(e);
  assert.ok(Math.abs(area - Math.PI * 20 * 10) < 0.05 * Math.PI * 200, `ellipse area ${area}`);
  assert.equal(e[40 * W + 50], 255);
  assert.equal(e[40 * W + 5], 0);
});
test('brush adds along a stroke, honours hardness, and erases', () => {
  const d = makeMaskData(W, H);
  brushStroke(d, W, H, [{ x: 20, y: 40 }, { x: 80, y: 40 }], 6, 1, true);
  assert.equal(d[40 * W + 50], 255);
  assert.equal(d[10 * W + 50], 0);
  assert.ok(count(d) > 60 * 10);
  const soft = makeMaskData(W, H);
  brushStroke(soft, W, H, [{ x: 50, y: 40 }], 10, 0, true);
  assert.ok(soft[40 * W + 50] > 200 && soft[40 * W + 57] < 200 && soft[40 * W + 57] > 0, 'soft brush falls off');
  brushStroke(d, W, H, [{ x: 50, y: 40 }], 20, 1, false);
  assert.equal(d[40 * W + 50], 0);
});
test('invert, grow and shrink', () => {
  const d = makeMaskData(W, H);
  fillRect(d, W, H, 40, 30, 60, 50);
  const a = count(d);
  growMask(d, W, H, 3);
  assert.equal(count(d), (20 + 6) * (20 + 6));
  shrinkMask(d, W, H, 3);
  assert.equal(count(d), a);
  invertMask(d);
  assert.equal(count(d), W * H - a);
});
test('feather widens the transition and keeps the inside', () => {
  const d = makeMaskData(W, H);
  fillRect(d, W, H, 30, 20, 70, 60);
  const hard = featherMask(d, W, H, 0);
  assert.equal(hard[40 * W + 30], 1);
  assert.equal(hard[40 * W + 29], 0);
  const soft = featherMask(d, W, H, 40);
  assert.ok(soft[40 * W + 29] > 0 && soft[40 * W + 29] < 1, 'edge pixel outside is now partial');
  assert.ok(soft[40 * W + 50] > 0.99, 'centre stays full');
  assert.ok(Array.from(soft).every((v) => v >= 0 && v <= 1.0000001));
  // sampling at pixel centres of an identical size returns the values
  assert.ok(Math.abs(sampleAt(soft, W, H, 29, 40, W, H) - soft[40 * W + 29]) < 1e-6);
});
test('shapes are stored as fractions and rasterise at any size', () => {
  const a = makeMaskData(100, 100), b = makeMaskData(200, 200);
  const s = { kind: 'rect', cx: 0.5, cy: 0.5, w: 0.4, h: 0.2 };
  applyShape(a, 100, 100, s);
  applyShape(b, 200, 200, s);
  assert.ok(Math.abs(maskCoverage(a) - 0.08) < 0.005 && Math.abs(maskCoverage(b) - 0.08) < 0.005);
});
test('mask store: labels, history per edit, limits', () => {
  const st = new MaskStore(W, H);
  const m = st.create({ label: 'Diver' });
  assert.throws(() => st.create({ label: 'diver' }), /already exists/);
  assert.throws(() => checkLabel('bad;name'), /letters, digits/);
  assert.throws(() => checkLabel(''), /1 to 40/);
  st.edit(m.id, (d) => fillRect(d, W, H, 0, 0, 10, 10));
  st.edit(m.id, (d) => fillRect(d, W, H, 20, 20, 30, 30));
  assert.equal(count(m.data), 200);
  const v = m.version;
  st.undo();
  assert.equal(count(m.data), 100);
  st.undo();
  assert.equal(count(m.data), 0);
  assert.equal(st.undo(), null);
  st.redo(); st.redo();
  assert.equal(count(m.data), 200);
  assert.ok(m.version > v);
  for (let i = 0; i < MAX_MASKS - 1; i++) st.create({ label: `m ${i}` });
  assert.throws(() => st.create({ label: 'one more' }), /At most/);
});
// A synthetic scene with known water: water on top (blue-green, smooth), an orange object inside it, a sand strip at the bottom.
function waterScene(w = 320, h = 200) {
  const data = new Uint8ClampedArray(w * h * 4);
  const truth = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    let rgb;
    const water = y < 150;
    const obj = x > 120 && x < 190 && y > 60 && y < 115;
    if (obj) rgb = [214, 120, 60];
    else if (water) rgb = [30 + (y / 150) * 8, 120 - (y / 150) * 25, 140 - (y / 150) * 20];
    else rgb = [190, 170, 120 + ((x * 7) % 9)];
    data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = 255;
    truth[y * w + x] = water && !obj ? 1 : 0;
  }
  return { img: { width: w, height: h, data }, truth };
}
test('rough water heuristic finds the water, not the object or the sand (IoU at least 0.7 on a synthetic scene)', () => {
  const { img, truth } = waterScene();
  const an = analyse(img);
  const r = estimateWaterMask(img, an.estimate.castHueDeg);
  assert.equal(r.found, true);
  let inter = 0, uni = 0;
  for (let i = 0; i < truth.length; i++) { const m = r.data[i] >= 128 ? 1 : 0; if (m && truth[i]) inter++; if (m || truth[i]) uni++; }
  const iou = inter / uni;
  console.log(`water heuristic IoU on the synthetic scene: ${iou.toFixed(3)}`);
  assert.ok(iou >= 0.7, `IoU ${iou}`);
  // deterministic
  const r2 = estimateWaterMask(img, an.estimate.castHueDeg);
  assert.deepEqual(Array.from(r2.data), Array.from(r.data));
});
test('water heuristic reports nothing found on a flat grey image instead of inventing a mask', () => {
  const w = 64, h = 64;
  const img = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(128) };
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  const r = estimateWaterMask(img, 180);
  assert.equal(r.found, false);
  assert.equal(r.coverage, 0);
});
