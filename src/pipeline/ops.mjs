// Per-pixel kernels and the render plan (design 7). Order of operations, each skipped exactly when its parameter is the identity value:
//   red recovery, white balance, levels stretch, dehaze, exposure, (Lab) contrast and saturation.
// buildPlan turns an EditState plus the analysis into plain numbers (gains, level limits, background light) so that a whole-image render and
// a tiled render apply exactly the same numbers. renderRegion then runs the fused per-pixel pass over any rectangle of the image.
import { SRGB_TO_LINEAR, linearToLab, labToLinear, encodeLinear } from '../core/colour.mjs';
import { percentileSorted } from '../core/stats.mjs';
import { PIPELINE_CONSTANTS as K, assertValid } from '../core/schema.mjs';
import { UweError } from '../core/errors.mjs';

const lumaOf = (r, g, b) => 0.2126729 * r + 0.7151522 * g + 0.072175 * b;

function trimmedMeans(S, n) {
  const Y = new Float64Array(n);
  for (let i = 0; i < n; i++) Y[i] = lumaOf(S[3 * i], S[3 * i + 1], S[3 * i + 2]);
  const sorted = Float64Array.from(Y).sort();
  const lo = percentileSorted(sorted, K.trimLow);
  const hi = percentileSorted(sorted, K.trimHigh);
  let r = 0, g = 0, b = 0, c = 0;
  for (let i = 0; i < n; i++) if (Y[i] >= lo && Y[i] <= hi) { r += S[3 * i]; g += S[3 * i + 1]; b += S[3 * i + 2]; c++; }
  c = Math.max(1, c);
  return [r / c, g / c, b / c];
}

// Per-channel multipliers equivalent to shifting mid grey by (a, b) in Lab (design 7 step 3, manual temperature and tint).
function labShiftMultipliers(da, db) {
  const grey = [0, 0, 0];
  const shifted = [0, 0, 0];
  labToLinear(50, 0, 0, grey);
  labToLinear(50, da, db, shifted);
  return [shifted[0] / grey[0], shifted[1] / grey[1], shifted[2] / grey[2]];
}

export function buildPlan(state, analysis) {
  assertValid(state);
  if (state.regions.length || state.use_depth || state.global.colour_match) {
    throw new UweError('E_NOT_IMPLEMENTED', 'Regions, depth and colour matching are not part of the LITE core yet', false);
  }
  const g = state.global;
  const n = analysis.sampleCount;
  const S = Float32Array.from(analysis.sample);
  const plan = {
    red: 0, redGain: 0, redScale: 1,
    wb: false, gain: [1, 1, 1],
    levels: false, lo: [0, 0, 0], inv: [1, 1, 1], levelStrength: 0,
    dehaze: 0, bg: [0, 0, 0], tmap: analysis.tmap,
    exposure: 1, hasExposure: false,
    contrast: g.contrast * K.contrastStrength, saturation: g.saturation,
    identity: false,
  };

  // step 2: red recovery
  const rr = g.red_recovery;
  if (rr !== 0) {
    plan.red = rr;
    plan.redGain = rr > 0 ? rr * Math.max(0, analysis.means.g - analysis.means.r) : 0;
    plan.redScale = rr < 0 ? 1 + K.redRecoveryNegativeGain * rr : 1;
  }
  const redOne = (r, gg) => (plan.red > 0 ? r + plan.redGain * Math.max(0, 1 - r) * gg : plan.red < 0 ? r * plan.redScale : r);
  if (plan.red !== 0) for (let i = 0; i < n; i++) S[3 * i] = redOne(S[3 * i], S[3 * i + 1]);

  // step 3: white balance (gray-world on the trimmed set, blended in log space) and manual temperature and tint
  const wbs = g.white_balance;
  if (wbs.strength > 0 || wbs.temp !== 0 || wbs.tint !== 0) {
    plan.wb = true;
    const gains = [1, 1, 1];
    if (wbs.strength > 0) {
      const m = trimmedMeans(S, n);
      const gray = (m[0] + m[1] + m[2]) / 3;
      for (let c = 0; c < 3; c++) gains[c] = m[c] > 1e-4 ? Math.exp(wbs.strength * Math.log(gray / m[c])) : 1;
    }
    if (wbs.temp !== 0 || wbs.tint !== 0) {
      const mm = labShiftMultipliers(wbs.tint * K.tintLabShift, wbs.temp * K.tempLabShift);
      for (let c = 0; c < 3; c++) gains[c] *= mm[c];
    }
    plan.gain = gains;
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) S[3 * i + c] *= gains[c];
  }

  // step 4: per-channel level stretch, blended by strength
  const lv = g.levels;
  if (lv.strength > 0) {
    const chan = new Float64Array(n);
    for (let c = 0; c < 3; c++) {
      for (let i = 0; i < n; i++) chan[i] = S[3 * i + c];
      chan.sort();
      const lo = percentileSorted(chan, lv.clip_low);
      const hi = percentileSorted(chan, 1 - lv.clip_high);
      if (hi - lo > 1e-4) { plan.lo[c] = lo; plan.inv[c] = 1 / (hi - lo); plan.levels = true; }
    }
    plan.levelStrength = lv.strength;
  }

  // step 5: dehaze. The background light goes through the same earlier per-channel steps so that it is expressed in the same space as the pixels.
  if (g.dehaze > 0) {
    plan.dehaze = g.dehaze;
    let [r, gg, b] = analysis.background;
    r = redOne(r, gg);
    const bgv = [r * plan.gain[0], gg * plan.gain[1], b * plan.gain[2]];
    if (plan.levels) for (let c = 0; c < 3; c++) {
      const st = Math.min(1, Math.max(0, (bgv[c] - plan.lo[c]) * plan.inv[c]));
      bgv[c] = bgv[c] + plan.levelStrength * (st - bgv[c]);
    }
    plan.bg = bgv;
  }

  // step 6: exposure
  if (g.exposure !== 0) { plan.hasExposure = true; plan.exposure = Math.pow(2, g.exposure); }

  plan.hasLab = plan.contrast !== 0 || plan.saturation !== 0;
  plan.identity = plan.red === 0 && !plan.wb && plan.levelStrength === 0 && plan.dehaze === 0 && !plan.hasExposure && !plan.hasLab;
  return plan;
}

// Renders the rectangle (x0, y0, w, h) of a W x H image. src and out are full-size RGBA buffers; only the rectangle is written.
// Returns the number of channel values that had to be clamped: [below zero, above one].
export function renderRegion(src, out, W, H, x0, y0, w, h, plan) {
  if (plan.identity) {
    for (let y = y0; y < y0 + h; y++) {
      const a = (y * W + x0) * 4;
      out.set(src.subarray(a, a + w * 4), a);
    }
    return [0, 0];
  }
  const red = plan.red, redGain = plan.redGain, redScale = plan.redScale;
  const wb = plan.wb, g0 = plan.gain[0], g1 = plan.gain[1], g2 = plan.gain[2];
  const lvOn = plan.levels, ls = plan.levelStrength;
  const lo0 = plan.lo[0], lo1 = plan.lo[1], lo2 = plan.lo[2], in0 = plan.inv[0], in1 = plan.inv[1], in2 = plan.inv[2];
  const dh = plan.dehaze, B0 = plan.bg[0], B1 = plan.bg[1], B2 = plan.bg[2];
  const expOn = plan.hasExposure, expM = plan.exposure;
  const labOn = plan.hasLab, con = plan.contrast, sat = plan.saturation;
  const tmin = K.dehazeMinTransmission;
  const prot = K.saturationChromaProtect;
  const lab = [0, 0, 0];
  const rgb = [0, 0, 0];
  let clipLow = 0, clipHigh = 0;

  // bilinear lookup tables for the transmission map (position-based, so tiling does not change the result)
  let tw = 0, th = 0, td = null, cx0, cx1, cfx;
  if (dh > 0) {
    tw = plan.tmap.width; th = plan.tmap.height; td = plan.tmap.data;
    cx0 = new Int32Array(w); cx1 = new Int32Array(w); cfx = new Float32Array(w);
    for (let i = 0; i < w; i++) {
      const fx = Math.min(tw - 1, Math.max(0, ((x0 + i + 0.5) / W) * tw - 0.5));
      const a = Math.floor(fx);
      cx0[i] = a; cx1[i] = Math.min(tw - 1, a + 1); cfx[i] = fx - a;
    }
  }

  for (let y = y0; y < y0 + h; y++) {
    let ry0 = 0, ry1 = 0, rfy = 0;
    if (dh > 0) {
      const fy = Math.min(th - 1, Math.max(0, ((y + 0.5) / H) * th - 0.5));
      ry0 = Math.floor(fy); ry1 = Math.min(th - 1, ry0 + 1); rfy = fy - ry0;
    }
    let p = (y * W + x0) * 4;
    for (let i = 0; i < w; i++, p += 4) {
      let r = SRGB_TO_LINEAR[src[p]];
      let g = SRGB_TO_LINEAR[src[p + 1]];
      let b = SRGB_TO_LINEAR[src[p + 2]];
      if (red > 0) { const k = 1 - r; r += redGain * (k > 0 ? k : 0) * g; }
      else if (red < 0) r *= redScale;
      if (wb) { r *= g0; g *= g1; b *= g2; }
      if (lvOn) {
        let s = (r - lo0) * in0; s = s < 0 ? 0 : s > 1 ? 1 : s; r += ls * (s - r);
        s = (g - lo1) * in1; s = s < 0 ? 0 : s > 1 ? 1 : s; g += ls * (s - g);
        s = (b - lo2) * in2; s = s < 0 ? 0 : s > 1 ? 1 : s; b += ls * (s - b);
      }
      if (dh > 0) {
        const a = cx0[i], c = cx1[i], f = cfx[i];
        const t0 = td[ry0 * tw + a] * (1 - f) + td[ry0 * tw + c] * f;
        const t1 = td[ry1 * tw + a] * (1 - f) + td[ry1 * tw + c] * f;
        let t = t0 * (1 - rfy) + t1 * rfy;
        if (t < tmin) t = tmin;
        const inv = 1 / t;
        r += dh * ((r - B0) * inv + B0 - r);
        g += dh * ((g - B1) * inv + B1 - g);
        b += dh * ((b - B2) * inv + B2 - b);
      }
      if (expOn) { r *= expM; g *= expM; b *= expM; }
      if (labOn) {
        r = r < 0 ? 0 : r > 1 ? 1 : r; g = g < 0 ? 0 : g > 1 ? 1 : g; b = b < 0 ? 0 : b > 1 ? 1 : b;
        linearToLab(r, g, b, lab);
        let L = lab[0], A = lab[1], Bb = lab[2];
        if (con !== 0) { const x = L / 100; L = 100 * (x + con * (x * x * (3 - 2 * x) - x)); }
        if (sat !== 0) {
          const C = Math.sqrt(A * A + Bb * Bb);
          let t = C / prot; t = t > 1 ? 1 : t;
          const wC = t * t * (3 - 2 * t);
          let u = (L - 90) / 10; u = u < 0 ? 0 : u > 1 ? 1 : u;
          const wH = 1 - u * u * (3 - 2 * u);
          let fct = 1 + sat * wC * wH; if (fct < 0) fct = 0;
          A *= fct; Bb *= fct;
        }
        labToLinear(L, A, Bb, rgb);
        r = rgb[0]; g = rgb[1]; b = rgb[2];
      }
      if (r < 0) clipLow++; else if (r > 1) clipHigh++;
      if (g < 0) clipLow++; else if (g > 1) clipHigh++;
      if (b < 0) clipLow++; else if (b > 1) clipHigh++;
      out[p] = encodeLinear(r);
      out[p + 1] = encodeLinear(g);
      out[p + 2] = encodeLinear(b);
      out[p + 3] = 255;
    }
  }
  return [clipLow, clipHigh];
}
