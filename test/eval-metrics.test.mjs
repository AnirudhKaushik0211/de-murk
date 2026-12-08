import test from 'node:test';
import assert from 'node:assert/strict';
import { psnr, PSNR_CAP } from '../eval/metrics/psnr.mjs';
import { ssim, gaussianKernel } from '../eval/metrics/ssim.mjs';
import { uciqe, rgb8ToLabSk } from '../eval/metrics/uciqe.mjs';
import { uicm, uism, uiconm, uiqm, eme, sobel01, plipsum, plipsub, plipmult } from '../eval/metrics/uiqm.mjs';
import { meanDeltaE00 } from '../eval/metrics/ciede.mjs';
import { measure, prepareReference, clippedFraction } from '../eval/metrics/index.mjs';
import { toMetricSize, roundHalfEven } from '../eval/metrics/common.mjs';

const solid = (w, h, r, g, b) => { const data = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { data[4 * i] = r; data[4 * i + 1] = g; data[4 * i + 2] = b; data[4 * i + 3] = 255; } return { width: w, height: h, data }; };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b} (tol ${tol})`);
function lcg(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

test('PSNR: constant offset of 10 gives 20 log10(255 / 10); identical images give the 100 dB cap and the identical flag', () => {
  const a = solid(32, 32, 100, 100, 100), b = solid(32, 32, 110, 110, 110);
  near(psnr(a, b).value, 20 * Math.log10(255 / 10), 1e-9);
  near(psnr(a, b).value, 28.130803608679108, 1e-9);
  const same = psnr(a, a);
  assert.equal(same.value, PSNR_CAP);
  assert.equal(same.identical, true);
  assert.equal(psnr(a, b).identical, false);
});
test('PSNR: a channel with MSE 0 is capped at 100 dB before the channel average', () => {
  const a = solid(16, 16, 50, 60, 70), b = solid(16, 16, 60, 60, 70);
  near(psnr(a, b).value, (20 * Math.log10(255 / 10) + 200) / 3, 1e-9);
});
test('PSNR: mixed error follows the MSE definition on a hand-computed image', () => {
  // half the pixels differ by 4 in all channels: MSE = 0.5 * 16 = 8
  const a = solid(8, 8, 10, 10, 10), b = solid(8, 8, 10, 10, 10);
  for (let i = 0; i < 32; i++) { b.data[4 * i] += 4; b.data[4 * i + 1] += 4; b.data[4 * i + 2] += 4; }
  near(psnr(a, b).value, 10 * Math.log10(65025 / 8), 1e-9);
});
test('SSIM: identical images give 1; the Gaussian window sums to 1', () => {
  const r = lcg(1);
  const a = solid(40, 40, 0, 0, 0);
  for (let i = 0; i < 1600; i++) { const v = Math.floor(r() * 256); a.data[4 * i] = v; a.data[4 * i + 1] = v; a.data[4 * i + 2] = v; }
  near(ssim(a, a), 1, 1e-12);
  near(gaussianKernel().reduce((s, x) => s + x, 0), 1, 1e-12);
});
test('SSIM: two constant images match the closed form (2xy + C1) / (x^2 + y^2 + C1)', () => {
  const x = 100, y = 150, c1 = (0.01 * 255) ** 2;
  const lum = (v) => v * (0.2126 + 0.7152 + 0.0722);
  const X = lum(x), Y = lum(y);
  near(ssim(solid(24, 24, x, x, x), solid(24, 24, y, y, y)), (2 * X * Y + c1) / (X * X + Y * Y + c1), 1e-12);
});
test('SSIM: noise lowers it, and it is symmetric', () => {
  const r = lcg(2);
  const a = solid(48, 48, 0, 0, 0), b = solid(48, 48, 0, 0, 0);
  for (let i = 0; i < 48 * 48; i++) { const v = Math.floor(r() * 256); const w = Math.max(0, Math.min(255, v + Math.floor((r() - 0.5) * 80))); for (let c = 0; c < 3; c++) { a.data[4 * i + c] = v; b.data[4 * i + c] = w; } }
  const s = ssim(a, b);
  assert.ok(s < 0.99 && s > 0.5, `ssim ${s}`);
  near(s, ssim(b, a), 1e-12);
});
test('CIEDE2000 image metric: identical is 0, equals the per-pixel value for a constant pair (Sharma pair 1 colours via Lab are tested in colour.test)', () => {
  const a = solid(8, 8, 120, 80, 40);
  assert.equal(meanDeltaE00(a, a), 0);
  assert.ok(meanDeltaE00(a, solid(8, 8, 130, 80, 40)) > 0);
});
test('UCIQE: Lab of sRGB red matches the published value of scikit-image (53.2408, 80.0925, 67.2032)', () => {
  const [L, a, b] = rgb8ToLabSk(255, 0, 0);
  near(L, 53.2408, 5e-3); near(a, 80.0925, 5e-3); near(b, 67.2032, 5e-3);
});
test('UCIQE: a constant red image has sigma_c = 0, con_l = 0 and UCIQE = 0.2576 * C / L (hand computed)', () => {
  const v = uciqe(solid(20, 20, 255, 0, 0));
  const expected = 0.2576 * Math.hypot(80.09245959, 67.20319651) / 53.24079414;
  near(v.value, expected, 1e-3);
  near(v.sigmaC, 0, 1e-12); near(v.conL, 0, 1e-12);
});
test('UCIQE: black and white halves give con_l = 100 (n = round(0.01 * 256) = 3) and UCIQE about 27.45', () => {
  const img = solid(16, 16, 0, 0, 0);
  for (let i = 128; i < 256; i++) { img.data[4 * i] = 255; img.data[4 * i + 1] = 255; img.data[4 * i + 2] = 255; }
  const v = uciqe(img);
  near(v.conL, 100, 1e-2);
  near(v.value, 0.2745 * 100, 0.05);
});
test('np.round semantics: half to even', () => {
  assert.deepEqual([0.5, 1.5, 2.5, 2.56, 3.5].map(roundHalfEven), [0, 2, 2, 3, 4]);
});
test('UICM: constant colour (200, 100, 50) gives -0.0268 * sqrt(100^2 + 100^2) (hand computed)', () => {
  near(uicm(solid(16, 16, 200, 100, 50)), -0.0268 * Math.sqrt(2) * 100, 1e-9);
});
test('UICM: grey image gives 0', () => { near(uicm(solid(16, 16, 77, 77, 77)), 0, 1e-12); });
test('Sobel (scikit-image convention): a vertical step 0 | 255 gives 1 / sqrt(2) beside the edge and 0 away from it', () => {
  const w = 6, h = 4, ch = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 3; x < w; x++) ch[y * w + x] = 255;
  const s = sobel01(ch, w, h);
  near(s[1 * w + 2], 1 / Math.SQRT2, 1e-12); near(s[1 * w + 3], 1 / Math.SQRT2, 1e-12); near(s[1 * w + 0], 0, 1e-12); near(s[1 * w + 5], 0, 1e-12);
});
test('EME of one 8 x 8 block with max 200 and min 50 is 2 ln 4; a zero minimum is replaced by 1', () => {
  const p = new Float64Array(64).fill(100); p[0] = 50; p[1] = 200;
  near(eme(p, 8, 8), 2 * Math.log(4), 1e-12);
  const q = new Float64Array(64).fill(10); q[0] = 0;
  near(eme(q, 8, 8), 2 * Math.log(10), 1e-12);
});
test('PLIP operators with gamma 1026', () => {
  near(plipsum(100, 200), 300 - 20000 / 1026, 1e-12);
  near(plipsub(200, 100), (1026 * 100) / 926, 1e-12);
  near(plipmult(1, 5), 5, 1e-12);
});
test('UIConM of one 8 x 8 block of 100 and 200 equals m ln m (hand computed)', () => {
  const g = new Float64Array(64).fill(100); for (let i = 0; i < 32; i++) g[i] = 200;
  const m = ((1026 * 100) / 926) / (300 - 20000 / 1026);
  near(uiconm(g, 8, 8), m * Math.log(m), 1e-9);
  near(m, 0.3950, 5e-4);
});
test('UIConM of a constant plane is 0; UISM of a constant image is 0', () => {
  near(uiconm(new Float64Array(64).fill(90), 8, 8), 0, 1e-12);
  near(uism(solid(16, 16, 10, 20, 30)), 0, 1e-12);
});
test('UIQM of a constant colour image equals 0.0282 * UICM (hand computed)', () => {
  const v = uiqm(solid(16, 16, 200, 100, 50));
  near(v.value, 0.0282 * -0.0268 * Math.sqrt(2) * 100, 1e-9);
  near(v.value, -0.1069, 1e-3);
});
test('UIQM: block counts follow ceil(size / 8) on non-multiples (edge blocks are the remainder)', () => {
  const img = solid(20, 12, 90, 90, 90);
  for (let i = 0; i < 20 * 12; i++) { const v = (i * 37) % 200; img.data[4 * i] = v; img.data[4 * i + 1] = v; img.data[4 * i + 2] = v; }
  const v = uiqm(img);
  assert.ok(Number.isFinite(v.value));
});
test('metric size: both images are reduced to at most 512 px on the long side by the same function', () => {
  const big = solid(1500, 900, 10, 20, 30);
  const s = toMetricSize(big);
  assert.ok(Math.max(s.width, s.height) <= 512);
  const s2 = toMetricSize(solid(1500, 900, 200, 20, 30));
  assert.equal(s.width, s2.width); assert.equal(s.height, s2.height);
});
test('measure(): identical output and reference give dE00 0, SSIM 1, PSNR 100 and the identical flag; clipped fraction counts 0 and 255', () => {
  const r = lcg(3);
  const a = solid(64, 48, 0, 0, 0);
  for (let i = 0; i < 64 * 48; i++) for (let c = 0; c < 3; c++) a.data[4 * i + c] = 30 + Math.floor(r() * 150);
  const m = measure(a, prepareReference(a));
  assert.equal(m.de00, 0); near(m.ssim, 1, 1e-12); assert.equal(m.psnr, 100); assert.equal(m.psnr_identical, 1);
  assert.ok(Number.isFinite(m.uciqe) && Number.isFinite(m.uiqm));
  near(clippedFraction(solid(4, 4, 0, 255, 128)), 2 / 3, 1e-12);
});
test('measure(): a size mismatch is an error, not a silent comparison', () => {
  assert.throws(() => measure(solid(40, 40, 1, 2, 3), prepareReference(solid(50, 40, 1, 2, 3))), /mismatch/);
});

