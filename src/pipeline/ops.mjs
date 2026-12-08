// Per-pixel kernels and the render plan (design 7). Order of operations, each skipped exactly when its parameter is the identity value:
//   red recovery, white balance, levels stretch, dehaze, exposure, (Lab) contrast and saturation.
// buildPlan turns an EditState plus the analysis into plain numbers (gains, level limits, background light) so that a whole-image render and
// a tiled render apply exactly the same numbers. renderRegion then runs the fused per-pixel pass over any rectangle of the image.
import { SRGB_TO_LINEAR, labToLinear, linearToLab, encodeLinear, LAB_F_LUT, LAB_F_STEPS, LAB_WHITE } from '../core/colour.mjs';
import { percentileSorted } from '../core/stats.mjs';
import { PIPELINE_CONSTANTS as K, assertValid } from '../core/schema.mjs';
import { UweError } from '../core/errors.mjs';
import { featherMask, sampleAt } from './masks.mjs';

const [XN, , ZN] = LAB_WHITE;
const invXN = 1 / XN;
const invZN = 1 / ZN;
const LUT = LAB_F_LUT;
const LUT_N = LAB_F_STEPS;
const LAB_EPS = 216 / 24389;
const LAB_KAPPA = 24389 / 27;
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

// Steps 2 to 4 depend only on the red, white-balance and levels parameters and the analysis sample. Sorting the sample is the costly part, so the
// result is remembered for the last (analysis, parameters) pair: dragging exposure, contrast, saturation or dehaze does not repeat it.
let stageCache = { analysis: null, key: '', stage: null };

function computeStage(g, analysis) {
  const n = analysis.sampleCount;
  const S = Float32Array.from(analysis.sample);
  const st = { red: 0, redGain: 0, redScale: 1, wb: false, gain: [1, 1, 1], levels: false, lo: [0, 0, 0], inv: [1, 1, 1], levelStrength: 0 };

  // step 2: red recovery
  const rr = g.red_recovery;
  if (rr !== 0) {
    st.red = rr;
    st.redGain = rr > 0 ? rr * Math.max(0, analysis.means.g - analysis.means.r) : 0;
    st.redScale = rr < 0 ? 1 + K.redRecoveryNegativeGain * rr : 1;
    for (let i = 0; i < n; i++) S[3 * i] = redOne(st, S[3 * i], S[3 * i + 1]);
  }

  // step 3: white balance (gray-world on the trimmed set, blended in log space) and manual temperature and tint
  const wbs = g.white_balance;
  if (wbs.strength > 0 || wbs.temp !== 0 || wbs.tint !== 0) {
    st.wb = true;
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
    st.gain = gains;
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
      if (hi - lo > 1e-4) { st.lo[c] = lo; st.inv[c] = 1 / (hi - lo); st.levels = true; }
    }
    st.levelStrength = lv.strength;
  }
  return st;
}

const redOne = (st, r, gg) => (st.red > 0 ? r + st.redGain * Math.max(0, 1 - r) * gg : st.red < 0 ? r * st.redScale : r);

// Feathered masks are remembered per mask entry, version and feather value, so dragging a region slider does not blur the mask again.
const featherCache = new WeakMap();
function featheredFor(entry, feather) {
  const c = featherCache.get(entry);
  if (c && c.version === entry.version && c.feather === feather && c.data === entry.data) return c.f;
  const f = featherMask(entry.data, entry.w, entry.h, feather);
  featherCache.set(entry, { version: entry.version, feather, data: entry.data, f });
  return f;
}
// Plain numbers for one region's operations (design 7 step 9): the same formulas as the global steps 2, 3, 6 and 7, applied on top of the global result.
function regionOpsPlan(ops, analysis) {
  const o = { red: ops.red_recovery || 0, redGain: 0, redScale: 1, gain: null, exposure: 1, hasExposure: false, contrast: (ops.contrast || 0) * K.contrastStrength, saturation: ops.saturation || 0 };
  if (o.red > 0) o.redGain = o.red * Math.max(0, analysis.means.g - analysis.means.r);
  if (o.red < 0) o.redScale = 1 + K.redRecoveryNegativeGain * o.red;
  const temp = ops.temp || 0, tint = ops.tint || 0;
  if (temp !== 0 || tint !== 0) o.gain = labShiftMultipliers(tint * K.tintLabShift, temp * K.tempLabShift);
  if ((ops.exposure || 0) !== 0) { o.hasExposure = true; o.exposure = Math.pow(2, ops.exposure); }
  o.hasLab = o.contrast !== 0 || o.saturation !== 0;
  o.noop = o.red === 0 && !o.gain && !o.hasExposure && !o.hasLab;
  return o;
}
// masks: anything with get(id) returning {w, h, data (Uint8, 0..255), version} (a Map, or the MaskStore). Needed only when the state has regions.
export function buildPlan(state, analysis, masks = null) {
  assertValid(state);
  const g = state.global;
  const key = JSON.stringify([g.red_recovery, g.white_balance, g.levels]);
  if (stageCache.analysis !== analysis || stageCache.key !== key) stageCache = { analysis, key, stage: computeStage(g, analysis) };
  const plan = {
    ...stageCache.stage,
    dehaze: 0, bg: [0, 0, 0], tmap: analysis.tmap, tmapRgb: null, depthUsed: false,
    exposure: 1, hasExposure: false,
    contrast: g.contrast * K.contrastStrength, saturation: g.saturation,
    identity: false,
  };
  // step 5: dehaze. The background light goes through the same earlier per-channel steps so that it is expressed in the same space as the pixels.
  if (g.dehaze > 0) {
    plan.dehaze = g.dehaze;
    let [r, gg, b] = analysis.background;
    r = redOne(plan, r, gg);
    const bgv = [r * plan.gain[0], gg * plan.gain[1], b * plan.gain[2]];
    if (plan.levels) for (let c = 0; c < 3; c++) {
      const st = Math.min(1, Math.max(0, (bgv[c] - plan.lo[c]) * plan.inv[c]));
      bgv[c] = bgv[c] + plan.levelStrength * (st - bgv[c]);
    }
    plan.bg = bgv;
  }

  // step 5 with depth (design 7.2, FR-33): when the switch is on and the fit of analysis.depth passed its guard, the dehaze uses one transmission map per channel,
  // t_c(x) = exp(-beta_c (z(x) + z0_c)), instead of the single dark-channel map. Otherwise the Lite estimate is used, exactly as without the switch.
  if (state.use_depth && analysis.depth && analysis.depth.used && analysis.depth.t) {
    plan.tmapRgb = { width: analysis.depth.width, height: analysis.depth.height, data: analysis.depth.t };
    plan.depthUsed = true;
  }
  // step 6: exposure
  if (g.exposure !== 0) { plan.hasExposure = true; plan.exposure = Math.pow(2, g.exposure); }

  // step 7 (second part): colour match, a per-channel affine map in Lab blended by strength (design 9.2)
  const cm = g.colour_match;
  plan.cm = cm && cm.strength > 0 ? { s: cm.strength, sc: cm.lab_scale.slice(), sh: cm.lab_shift.slice() } : null;
  plan.hasLab = plan.contrast !== 0 || plan.saturation !== 0 || plan.cm !== null;
  plan.identity = plan.red === 0 && !plan.wb && plan.levelStrength === 0 && plan.dehaze === 0 && !plan.hasExposure && !plan.hasLab;
  // step 9: regions, in list order
  plan.regions = [];
  for (const r of state.regions) {
    const entry = masks && masks.get ? masks.get(r.mask) : null;
    if (!entry) throw new UweError('E_STATE', 'An edit refers to a mask that is not available.', true);
    const ops = regionOpsPlan(r.ops, analysis);
    if (!ops.noop) plan.regions.push({ mw: entry.w, mh: entry.h, f: featheredFor(entry, r.feather), ops });
  }
  return plan;
}

// Renders the rectangle (x0, y0, w, h) of a W x H image. src and out are full-size RGBA buffers; only the rectangle is written.
// Returns the number of channel values that had to be clamped: [below zero, above one].
export function renderRegion(src0, out0, W, H, x0, y0, w, h, plan) {
  const clipped = renderGlobal(src0, out0, W, H, x0, y0, w, h, plan);
  if (plan.regions.length) {
    const out = out0 instanceof Uint8Array ? out0 : new Uint8Array(out0.buffer, out0.byteOffset, out0.length);
    for (const reg of plan.regions) applyRegion(out, W, H, x0, y0, w, h, reg);
  }
  return clipped;
}
const LAB_TMP = [0, 0, 0];
const RGB_TMP = [0, 0, 0];
// Region pass: out = (1 - m) * base + m * op(base) in linear light, where base is the already rendered global result.
function applyRegion(out, W, H, x0, y0, w, h, reg) {
  const o = reg.ops, f = reg.f, mw = reg.mw, mh = reg.mh;
  const prot = K.saturationChromaProtect;
  for (let y = y0; y < y0 + h; y++) {
    let p = (y * W + x0) * 4;
    for (let x = x0; x < x0 + w; x++, p += 4) {
      const m = sampleAt(f, mw, mh, x, y, W, H);
      if (m <= 0) continue;
      const r0 = SRGB_TO_LINEAR[out[p]], g0 = SRGB_TO_LINEAR[out[p + 1]], b0 = SRGB_TO_LINEAR[out[p + 2]];
      let r = r0, g = g0, b = b0;
      if (o.red > 0) { const k = 1 - r; r += o.redGain * (k > 0 ? k : 0) * g; }
      else if (o.red < 0) r *= o.redScale;
      if (o.gain) { r *= o.gain[0]; g *= o.gain[1]; b *= o.gain[2]; }
      if (o.hasExposure) { r *= o.exposure; g *= o.exposure; b *= o.exposure; }
      if (o.hasLab) {
        r = r < 0 ? 0 : r > 1 ? 1 : r; g = g < 0 ? 0 : g > 1 ? 1 : g; b = b < 0 ? 0 : b > 1 ? 1 : b;
        linearToLab(r, g, b, LAB_TMP);
        let L = LAB_TMP[0], A = LAB_TMP[1], Bb = LAB_TMP[2];
        if (o.contrast !== 0) { const xx = L / 100; L = 100 * (xx + o.contrast * (xx * xx * (3 - 2 * xx) - xx)); }
        if (o.saturation !== 0) {
          const C = Math.sqrt(A * A + Bb * Bb);
          let t = C / prot; t = t > 1 ? 1 : t;
          const wC = t * t * (3 - 2 * t);
          let uu = (L - 90) / 10; uu = uu < 0 ? 0 : uu > 1 ? 1 : uu;
          const wH = 1 - uu * uu * (3 - 2 * uu);
          let fct = 1 + o.saturation * wC * wH; if (fct < 0) fct = 0;
          A *= fct; Bb *= fct;
        }
        labToLinear(L, A, Bb, RGB_TMP);
        r = RGB_TMP[0]; g = RGB_TMP[1]; b = RGB_TMP[2];
      }
      if (m < 1) { r = r0 + m * (r - r0); g = g0 + m * (g - g0); b = b0 + m * (b - b0); }
      out[p] = encodeLinear(r);
      out[p + 1] = encodeLinear(g);
      out[p + 2] = encodeLinear(b);
    }
  }
}
function renderGlobal(src0, out0, W, H, x0, y0, w, h, plan) {
  // Plain Uint8Array views over the same bytes: stores into a Uint8ClampedArray pay for clamping and rounding on every write, and every value written here is already an integer 0..255.
  const src = src0 instanceof Uint8Array ? src0 : new Uint8Array(src0.buffer, src0.byteOffset, src0.length);
  const out = out0 instanceof Uint8Array ? out0 : new Uint8Array(out0.buffer, out0.byteOffset, out0.length);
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
  const cmOn = plan.cm !== null, cmS = cmOn ? plan.cm.s : 0;
  const cmSc0 = cmOn ? plan.cm.sc[0] : 1, cmSc1 = cmOn ? plan.cm.sc[1] : 1, cmSc2 = cmOn ? plan.cm.sc[2] : 1;
  const cmSh0 = cmOn ? plan.cm.sh[0] : 0, cmSh1 = cmOn ? plan.cm.sh[1] : 0, cmSh2 = cmOn ? plan.cm.sh[2] : 0;
  const tmin = K.dehazeMinTransmission;
  const prot = K.saturationChromaProtect;
  let clipLow = 0, clipHigh = 0;

  // bilinear lookup tables for the transmission map (position-based, so tiling does not change the result)
  const rgbT = dh > 0 && plan.tmapRgb ? plan.tmapRgb : null;
  let tw = 0, th = 0, td = null, cx0, cx1, cfx;
  if (dh > 0) {
    const tm = rgbT || plan.tmap;
    tw = tm.width; th = tm.height; td = tm.data;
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
        if (rgbT) {
          // per-channel transmission planes (red, green, blue), bilinear like the single map
          const plane = tw * th;
          const o00 = ry0 * tw + a, o01 = ry0 * tw + c, o10 = ry1 * tw + a, o11 = ry1 * tw + c;
          let tr = (td[o00] * (1 - f) + td[o01] * f) * (1 - rfy) + (td[o10] * (1 - f) + td[o11] * f) * rfy;
          let tg = (td[plane + o00] * (1 - f) + td[plane + o01] * f) * (1 - rfy) + (td[plane + o10] * (1 - f) + td[plane + o11] * f) * rfy;
          let tb = (td[2 * plane + o00] * (1 - f) + td[2 * plane + o01] * f) * (1 - rfy) + (td[2 * plane + o10] * (1 - f) + td[2 * plane + o11] * f) * rfy;
          if (tr < tmin) tr = tmin; if (tg < tmin) tg = tmin; if (tb < tmin) tb = tmin;
          r += dh * ((r - B0) / tr + B0 - r);
          g += dh * ((g - B1) / tg + B1 - g);
          b += dh * ((b - B2) / tb + B2 - b);
        } else {
          const t0 = td[ry0 * tw + a] * (1 - f) + td[ry0 * tw + c] * f;
          const t1 = td[ry1 * tw + a] * (1 - f) + td[ry1 * tw + c] * f;
          let t = t0 * (1 - rfy) + t1 * rfy;
          if (t < tmin) t = tmin;
          const inv = 1 / t;
          r += dh * ((r - B0) * inv + B0 - r);
          g += dh * ((g - B1) * inv + B1 - g);
          b += dh * ((b - B2) * inv + B2 - b);
        }
      }
      if (expOn) { r *= expM; g *= expM; b *= expM; }
      if (labOn) {
        r = r < 0 ? 0 : r > 1 ? 1 : r; g = g < 0 ? 0 : g > 1 ? 1 : g; b = b < 0 ? 0 : b > 1 ? 1 : b;
        // linear sRGB -> XYZ (D65, scaled by the white point) -> f(t) by table -> Lab
        let u = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) * invXN * LUT_N;
        let i0 = u | 0;
        const fx = LUT[i0] + (LUT[i0 + 1] - LUT[i0]) * (u - i0);
        u = (0.2126729 * r + 0.7151522 * g + 0.072175 * b) * LUT_N;
        i0 = u | 0;
        const fy = LUT[i0] + (LUT[i0 + 1] - LUT[i0]) * (u - i0);
        u = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) * invZN * LUT_N;
        i0 = u | 0;
        const fz = LUT[i0] + (LUT[i0 + 1] - LUT[i0]) * (u - i0);
        let L = 116 * fy - 16;
        let A = 500 * (fx - fy);
        let Bb = 200 * (fy - fz);
        if (con !== 0) { const x = L / 100; L = 100 * (x + con * (x * x * (3 - 2 * x) - x)); }
        if (sat !== 0) {
          const C = Math.sqrt(A * A + Bb * Bb);
          let t = C / prot; t = t > 1 ? 1 : t;
          const wC = t * t * (3 - 2 * t);
          let uu = (L - 90) / 10; uu = uu < 0 ? 0 : uu > 1 ? 1 : uu;
          const wH = 1 - uu * uu * (3 - 2 * uu);
          let fct = 1 + sat * wC * wH; if (fct < 0) fct = 0;
          A *= fct; Bb *= fct;
        }
        if (cmOn) {
          L += cmS * (L * cmSc0 + cmSh0 - L);
          A += cmS * (A * cmSc1 + cmSh1 - A);
          Bb += cmS * (Bb * cmSc2 + cmSh2 - Bb);
        }
        // Lab -> XYZ -> linear sRGB
        const fy2 = (L + 16) / 116;
        const fx2 = fy2 + A / 500;
        const fz2 = fy2 - Bb / 200;
        const X = XN * (fx2 * fx2 * fx2 > LAB_EPS ? fx2 * fx2 * fx2 : (116 * fx2 - 16) / LAB_KAPPA);
        const Y = L > 8 ? fy2 * fy2 * fy2 : L / LAB_KAPPA;
        const Z = ZN * (fz2 * fz2 * fz2 > LAB_EPS ? fz2 * fz2 * fz2 : (116 * fz2 - 16) / LAB_KAPPA);
        r = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
        g = -0.969266 * X + 1.8760108 * Y + 0.041556 * Z;
        b = 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;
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
