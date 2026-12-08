// Depth-aided water-colour estimate (design 7.2, FR-33). The depth model only supplies a relative inverse depth map; this module turns it into per-channel
// transmission maps with fixed arithmetic. Nothing here edits pixels: the maps feed the same deterministic dehaze step (ops.mjs) as the Lite estimate does.
// Steps as written in the design: (1) resize the model output to the analysis proxy, (2) normalise to a relative distance z (nearest 0, farthest 1),
// (3) sample the darkest value of each 16 px patch as a veiling-light sample, (4) fit y = k + beta z per channel by Huber regression with an intercept,
// (5) guard (pooled R squared and red attenuating faster than blue), (6) per-channel transmission t(x) = max(tMin, exp(-beta (z + z0))).
// The constants are the frozen A4 keys (eval/params-frozen.json, owner A4); they may be changed on the development split only, and never after HO-2.
import { SRGB_TO_LINEAR } from '../core/colour.mjs';
import { percentileSorted } from '../core/stats.mjs';
export const DEPTH_TRANSFORM = Object.freeze({ percentileLo: 0.02, percentileHi: 0.98, unusableRange: 1e-6, patch: 16, rClamp: 0.98, huberDeltaMad: 1.35, pooledR2Min: 0.2, tMin: 0.2 });
// Bilinear resize of a one-channel float map to w x h (pixel centres aligned).
export function resizeMap(src, sw, sh, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, ((y + 0.5) / h) * sh - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), wy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, ((x + 0.5) / w) * sw - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), wx = fx - x0;
      const a = src[y0 * sw + x0] * (1 - wx) + src[y0 * sw + x1] * wx;
      const b = src[y1 * sw + x0] * (1 - wx) + src[y1 * sw + x1] * wx;
      out[y * w + x] = a * (1 - wy) + b * wy;
    }
  }
  return out;
}
// Step 2: relative distance from a relative inverse depth. Returns null when the map is unusable.
export function relativeDistance(d, T = DEPTH_TRANSFORM) {
  const sorted = Float64Array.from(d).sort();
  const lo = percentileSorted(sorted, T.percentileLo);
  const hi = percentileSorted(sorted, T.percentileHi);
  if (!(hi - lo >= T.unusableRange)) return null;
  const z = new Float32Array(d.length);
  for (let i = 0; i < d.length; i++) { const dn = (d[i] - lo) / (hi - lo); z[i] = 1 - (dn < 0 ? 0 : dn > 1 ? 1 : dn); }
  return z;
}
const median = (a) => { const s = Float64Array.from(a).sort(); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
// Huber regression y = k + beta z by iteratively reweighted least squares, delta = huberDeltaMad times the MAD scale. through0: k fixed at 0.
export function huberFit(z, y, { delta = DEPTH_TRANSFORM.huberDeltaMad, through0 = false, iterations = 30 } = {}) {
  const n = z.length;
  const w = new Float64Array(n).fill(1);
  let k = 0, beta = 0;
  for (let it = 0; it < iterations; it++) {
    let sw = 0, sz = 0, sy = 0, szz = 0, szy = 0;
    for (let i = 0; i < n; i++) { sw += w[i]; sz += w[i] * z[i]; sy += w[i] * y[i]; szz += w[i] * z[i] * z[i]; szy += w[i] * z[i] * y[i]; }
    let nk, nb;
    if (through0) { nk = 0; nb = szz > 1e-12 ? szy / szz : 0; }
    else {
      const det = sw * szz - sz * sz;
      if (Math.abs(det) < 1e-12) return { ok: false, k: 0, beta: 0, r2: 0 };
      nb = (sw * szy - sz * sy) / det;
      nk = (sy - nb * sz) / sw;
    }
    const res = new Float64Array(n);
    for (let i = 0; i < n; i++) res[i] = y[i] - nk - nb * z[i];
    const med = median(res);
    const mad = median(res.map((r) => Math.abs(r - med)));
    const s = Math.max(1e-6, 1.4826 * mad);
    const cut = delta * s;
    let moved = Math.abs(nk - k) + Math.abs(nb - beta);
    k = nk; beta = nb;
    for (let i = 0; i < n; i++) { const a = Math.abs(res[i]); w[i] = a <= cut ? 1 : cut / a; }
    if (it > 0 && moved < 1e-9) break;
  }
  let ss = 0, st = 0, my = 0;
  for (let i = 0; i < n; i++) my += y[i];
  my /= n;
  for (let i = 0; i < n; i++) { const r = y[i] - k - beta * z[i]; ss += r * r; st += (y[i] - my) ** 2; }
  return { ok: true, k, beta, ssRes: ss, ssTot: st };
}
// img: analysis proxy {width, height, data RGBA 8-bit}. z: relative distance on the same grid (Float32Array, width x height). background: linear B per channel.
// Returns { used, reason, beta:[3], k:[3], z0:[3], r2, patches, width, height, t: Float32Array(3 * width * height) planar R, G, B } (t only when used).
export function fitTransmission(img, z, background, T = DEPTH_TRANSFORM) {
  const { width: w, height: h, data } = img;
  const P = T.patch;
  const nx = Math.floor(w / P), ny = Math.floor(h / P);
  if (nx < 3 || ny < 3) return { used: false, reason: 'the photo is too small for a depth fit' };
  const np = nx * ny;
  const pz = new Float64Array(np);
  const y = [new Float64Array(np), new Float64Array(np), new Float64Array(np)];
  const B = [Math.max(1e-3, background[0]), Math.max(1e-3, background[1]), Math.max(1e-3, background[2])];
  for (let py = 0; py < ny; py++) for (let px = 0; px < nx; px++) {
    const pi = py * nx + px;
    let zs = 0;
    const dark = [Infinity, Infinity, Infinity];
    for (let yy = 0; yy < P; yy++) {
      let i = (py * P + yy) * w + px * P;
      for (let xx = 0; xx < P; xx++, i++) {
        zs += z[i];
        for (let c = 0; c < 3; c++) { const v = SRGB_TO_LINEAR[data[4 * i + c]]; if (v < dark[c]) dark[c] = v; }
      }
    }
    pz[pi] = zs / (P * P);
    for (let c = 0; c < 3; c++) { const r = Math.min(T.rClamp, Math.max(0, dark[c] / B[c])); y[c][pi] = -Math.log(1 - r); }
  }
  const beta = [0, 0, 0], k = [0, 0, 0], z0 = [0, 0, 0];
  let ssRes = 0, ssTot = 0;
  for (let c = 0; c < 3; c++) {
    let f = huberFit(pz, y[c], { delta: T.huberDeltaMad });
    if (!f.ok) return { used: false, reason: 'the depth map has no spread on this photo' };
    if (f.beta <= 0) return { used: false, reason: 'the fit found no attenuation with distance in one colour channel' };
    if (f.k < 0) { f = huberFit(pz, y[c], { delta: T.huberDeltaMad, through0: true }); if (!f.ok || f.beta <= 0) return { used: false, reason: 'the fit found no attenuation with distance in one colour channel' }; }
    beta[c] = f.beta; k[c] = f.k; z0[c] = Math.max(0, f.k / f.beta);
    ssRes += f.ssRes; ssTot += f.ssTot;
  }
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
  if (!(r2 >= T.pooledR2Min)) return { used: false, reason: 'the depth did not explain the colour change of the photo (pooled R squared ' + r2.toFixed(2) + ')', beta, k, z0, r2, patches: np };
  if (!(beta[0] > beta[2])) return { used: false, reason: 'the fit did not show red fading faster than blue', beta, k, z0, r2, patches: np };
  const n = w * h;
  const t = new Float32Array(3 * n);
  for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) { const v = Math.exp(-beta[c] * (z[i] + z0[c])); t[c * n + i] = v < T.tMin ? T.tMin : v > 1 ? 1 : v; }
  return { used: true, reason: null, beta, k, z0, r2, patches: np, width: w, height: h, t };
}
// Whole transform: relative inverse depth at its own size -> fit on the analysis proxy. Returns the fit result plus `unusable` when the map has no range.
export function depthEstimate(img, depth, background, T = DEPTH_TRANSFORM) {
  if (!depth || !depth.data || !(depth.width > 1) || !(depth.height > 1)) return { used: false, reason: 'no depth map' };
  const d = resizeMap(depth.data, depth.width, depth.height, img.width, img.height);
  const z = relativeDistance(d, T);
  if (!z) return { used: false, reason: 'the depth map is flat' };
  return fitTransmission(img, z, background, T);
}
// What the readout shows (FR-15, FR-33): plain text, numbers rounded for display only.
export function describeDepth(fit) {
  if (!fit) return null;
  if (!fit.used) return { used: false, text: `Depth was not used for this photo: ${fit.reason}. The estimate is the one without depth.` };
  const r = (x) => x.toFixed(2);
  return { used: true, text: `Depth was used. Fitted fading per unit of relative distance: red ${r(fit.beta[0])}, green ${r(fit.beta[1])}, blue ${r(fit.beta[2])} (red to green ${r(fit.beta[0] / fit.beta[1])}). The fit explains ${Math.round(fit.r2 * 100)} % of the variation in the darkest colours.` };
}
