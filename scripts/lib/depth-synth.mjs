// Synthetic cases with a known relative distance for the depth transform (AC-10b, design 7.2). Shared by test/depth.test.mjs and eval/ac10b.mjs, so the
// numbers the evaluation report shows next to G2 are the ones the test checks.
import { mulberry32, randomCase } from './synth.mjs';
import { encodeLinear } from '../../src/core/colour.mjs';
import { fitTransmission, depthEstimate } from '../../src/pipeline/depth.mjs';
export const W = 256, H = 192;
// A scene whose patches all contain near-black pixels, with a known relative distance field zn in 0..1.
export function depthCase(rng) {
  const c = randomCase(rng);
  const z0 = 0.5 + 1.5 * rng();
  const Z = 3 + 5 * rng();
  const ax = rng() * 0.5, ay = 0.3 + 0.7 * rng(), ph = rng() * 6;
  const zn = new Float32Array(W * H);
  let lo = Infinity, hi = -Infinity;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = ax * (x / W) + ay * (y / H) + 0.15 * Math.sin(6 * (x / W) + ph) * Math.cos(5 * (y / H));
    zn[y * W + x] = v; if (v < lo) lo = v; if (v > hi) hi = v;
  }
  for (let i = 0; i < zn.length; i++) zn[i] = (zn[i] - lo) / (hi - lo);
  const img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let i = 0; i < W * H; i++) {
    const zp = z0 + Z * zn[i];
    for (let k = 0; k < 3; k++) {
      const J = 0.9 * rng() * rng() ** 0.5 * (rng() < 0.02 ? 0 : 1);
      const t = Math.exp(-c.beta[k] * zp);
      img.data[4 * i + k] = encodeLinear(J * t + c.B[k] * (1 - t));
    }
    img.data[4 * i + 3] = 255;
  }
  return { c, img, zn, z0, Z };
}
const ratioErr = (fit, c) => Math.abs(fit.beta[0] / fit.beta[1] / (c.beta[0] / c.beta[1]) - 1);
// Given the true relative distance: count of 200 cases with beta_R / beta_G within 10 %.
export function ac10bExact(n = 200, seed = 31000) {
  const rng = mulberry32(seed);
  let ok = 0, used = 0;
  for (let k = 0; k < n; k++) { const { c, img, zn } = depthCase(rng); const fit = fitTransmission(img, zn, c.B); if (!fit.used) continue; used++; if (ratioErr(fit, c) <= 0.1) ok++; }
  return { n, within: ok, used, tolerance: 0.1, required: Math.ceil(0.95 * n) };
}
// Given a simulated model output (inverse depth, random scale and shift, 2 % noise): count within 25 %.
export function ac10bSimulated(n = 200, seed = 32000) {
  const rng = mulberry32(seed);
  let ok = 0, used = 0;
  for (let k = 0; k < n; k++) {
    const { c, img, zn } = depthCase(rng);
    const a = 0.5 + 1.5 * rng(), b = -0.3 + 0.6 * rng(), e0 = 0.1;
    const raw = new Float32Array(zn.length);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < zn.length; i++) { raw[i] = a / (zn[i] + e0) + b; lo = Math.min(lo, raw[i]); hi = Math.max(hi, raw[i]); }
    const noise = mulberry32(777 + k);
    for (let i = 0; i < raw.length; i++) raw[i] += (noise() + noise() + noise() - 1.5) * 0.04 * (hi - lo);
    const fit = depthEstimate(img, { width: W, height: H, data: raw }, c.B);
    if (!fit.used) continue;
    used++;
    if (ratioErr(fit, c) <= 0.25) ok++;
  }
  return { n, within: ok, used, tolerance: 0.25, required: Math.ceil(0.8 * n) };
}
