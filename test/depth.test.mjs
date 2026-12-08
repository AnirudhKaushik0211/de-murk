// Depth-aided water-colour estimate (M8; AC-10b, AC-21; design 7.2). All data are synthetic with a known truth. The depth values here stand in for what the
// model returns; the model itself is not run in this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mulberry32, makeScene, underwater } from '../scripts/lib/synth.mjs';
import { analyse } from '../src/pipeline/analyse.mjs';
import { renderImage } from '../src/pipeline/render.mjs';
import { renderTiled } from '../src/pipeline/tiles.mjs';
import { buildPlan } from '../src/pipeline/ops.mjs';
import { identityState, setParam } from '../src/core/schema.mjs';
import { DEPTH_TRANSFORM, resizeMap, relativeDistance, huberFit, fitTransmission, depthEstimate, describeDepth } from '../src/pipeline/depth.mjs';
import { depthCase, ac10bExact, ac10bSimulated, W, H } from '../scripts/lib/depth-synth.mjs';
const hash = (o) => crypto.createHash('sha256').update(Buffer.from(o.data.buffer, o.data.byteOffset, o.data.length)).digest('hex');
test('AC-10b: given the true relative distance, the fitted beta_R / beta_G is within 10 % on at least 95 % of 200 cases', () => {
  const r = ac10bExact();
  console.log(`AC-10b exact depth: within 10 % ${r.within}/${r.n} (fit used ${r.used})`);
  assert.ok(r.within >= r.required, `only ${r.within} of 200 within 10 %`);
});
test('AC-10b: given a simulated model output (inverse depth with random scale and shift, 2 % noise), the ratio is within 25 % on at least 80 % of 200 cases', () => {
  const r = ac10bSimulated();
  console.log(`AC-10b simulated model output: within 25 % ${r.within}/${r.n} (fit used ${r.used})`);
  assert.ok(r.within >= r.required, `only ${r.within} of 200 within 25 %`);
});test('the guard rejects a depth map that has nothing to do with the photo, and a flat map, with a reason', () => {
  const rng = mulberry32(33000);
  const { c, img } = depthCase(rng);
  const noise = mulberry32(5);
  const junk = new Float32Array(W * H);
  for (let i = 0; i < junk.length; i++) junk[i] = noise();
  const f1 = depthEstimate(img, { width: W, height: H, data: junk }, c.B);
  assert.equal(f1.used, false);
  assert.match(f1.reason, /R squared|fading|attenuation/);
  const f2 = depthEstimate(img, { width: W, height: H, data: new Float32Array(W * H).fill(0.5) }, c.B);
  assert.equal(f2.used, false);
  assert.match(f2.reason, /flat/);
  assert.equal(depthEstimate(img, null, c.B).used, false);
  assert.match(describeDepth(f1).text, /not used/);
  const good = depthCase(mulberry32(33100));
  const fg = fitTransmission(good.img, good.zn, good.c.B);
  assert.equal(fg.used, true);
  assert.match(describeDepth(fg).text, /Depth was used/);
});
test('resize, relative distance and the Huber fit behave on simple inputs', () => {
  const src = Float32Array.from([0, 1, 2, 3]);
  assert.deepEqual(Array.from(resizeMap(src, 2, 2, 2, 2)), [0, 1, 2, 3]);
  const big = resizeMap(src, 2, 2, 4, 4);
  assert.equal(big.length, 16);
  assert.ok(big[0] <= big[15]);
  assert.equal(relativeDistance(new Float32Array(100).fill(3)), null);
  const z = relativeDistance(Float32Array.from({ length: 1000 }, (_, i) => i));
  assert.ok(z[0] > 0.99 && z[999] < 0.01, 'larger inverse depth is nearer, so z is smaller');
  // a line with one gross outlier: the fit stays near the line
  const x = Float64Array.from({ length: 40 }, (_, i) => i / 39), y = Float64Array.from(x, (v) => 0.2 + 1.5 * v);
  y[10] = 9;
  const f = huberFit(x, y);
  assert.ok(Math.abs(f.beta - 1.5) < 0.15 && Math.abs(f.k - 0.2) < 0.15, JSON.stringify(f));
  assert.equal(DEPTH_TRANSFORM.patch, 16);
});
test('AC-21: with the depth fit the dehaze changes; with the switch off, or with no fit, the render is byte-identical to the Lite render', () => {
  const rng = mulberry32(34000);
  const { c, img, zn } = depthCase(rng);
  const an = analyse(img);
  let s = setParam(identityState(), 'dehaze', 0.6);
  const lite = hash(renderImage(img, s, an));
  const fit = fitTransmission(img, zn, an.background);
  assert.equal(fit.used, true, fit.reason);
  an.depth = fit;
  assert.equal(hash(renderImage(img, s, an)), lite, 'switch off: the fit is ignored');
  s = { ...s, use_depth: true };
  const p = buildPlan(s, an);
  assert.equal(p.depthUsed, true);
  const withDepth = renderImage(img, s, an);
  assert.notEqual(hash(withDepth), lite, 'depth changes the haze removal');
  delete an.depth;
  assert.equal(hash(renderImage(img, s, an)), lite, 'no fit: Lite estimate');
  an.depth = { used: false, reason: 'test' };
  assert.equal(hash(renderImage(img, s, an)), lite, 'a rejected fit: Lite estimate');
  // tiled export equals the whole-image render with depth (AC-17 with depth)
  an.depth = fit;
  const tiled = renderTiled(img, s, an, { tileSize: 64 });
  assert.equal(hash({ data: tiled.data }), hash(withDepth), 'tiled equals whole');
  // dehaze 0: depth has nothing to act on
  const zero = { ...identityState(), use_depth: true };
  assert.equal(hash(renderImage(img, zero, an)), hash(img));
  void c;
});
test('the depth render is finite and every output pixel is derived from the source (provenance all zero)', () => {
  const rng = mulberry32(35000);
  const { img, zn } = depthCase(rng);
  const an = analyse(img);
  an.depth = fitTransmission(img, zn, an.background);
  const s = { ...setParam(identityState(), 'dehaze', 0.7), use_depth: true };
  const out = renderImage(img, s, an);
  const mean = (im) => { let t = 0; for (let i = 0; i < im.data.length; i += 4) t += im.data[i] + im.data[i + 1] + im.data[i + 2]; return t / (im.data.length / 4 * 3); };
  assert.ok(Number.isFinite(mean(out)));
  assert.ok(out.provenance.every((v) => v === 0), 'every pixel is derived from the source');
});
void makeScene; void underwater;
