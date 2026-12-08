// Image analysis (design 6.5, 7, 7.1, 7.2). Everything global is computed once on a 512 px analysis proxy and stored as small data:
//  - a sample of linear-light pixels (at most about 16k) used by the render plan to derive white-balance gains and level stretches,
//  - trimmed channel means, the background light and a transmission map (underwater dark-channel prior on green and blue),
//  - the water-colour estimate shown to the user (FR-15),
//  - the Auto-correct state (7.1).
import { SRGB_TO_LINEAR, linearToLab, hueDegrees } from '../core/colour.mjs';
import { percentileSorted } from '../core/stats.mjs';
import { PIPELINE_CONSTANTS as K, identityState, setParam } from '../core/schema.mjs';
import { downscale } from './proxy.mjs';

export const ANALYSIS_SIDE = 512;
const SAMPLE_MAX = 16384;
const VEIL_FRACTION = 0.02;

function minFilter1D(src, dst, w, h, r, horizontal) {
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const stride = horizontal ? 1 : w;
  const lineStride = horizontal ? w : 1;
  for (let l = 0; l < lines; l++) {
    const base = l * lineStride;
    for (let i = 0; i < len; i++) {
      const a = Math.max(0, i - r);
      const b = Math.min(len - 1, i + r);
      let m = Infinity;
      for (let j = a; j <= b; j++) { const v = src[base + j * stride]; if (v < m) m = v; }
      dst[base + i * stride] = m;
    }
  }
}

// Minimum over a (2r+1) square patch.
export function patchMin(values, w, h, r) {
  const tmp = new Float32Array(values.length);
  const out = new Float32Array(values.length);
  minFilter1D(values, tmp, w, h, r, true);
  minFilter1D(tmp, out, w, h, r, false);
  return out;
}

function trimmedSet(sample, n) {
  const Y = new Float64Array(n);
  for (let i = 0; i < n; i++) Y[i] = 0.2126729 * sample[3 * i] + 0.7151522 * sample[3 * i + 1] + 0.072175 * sample[3 * i + 2];
  const sorted = Float64Array.from(Y).sort();
  const lo = percentileSorted(sorted, K.trimLow);
  const hi = percentileSorted(sorted, K.trimHigh);
  const idx = [];
  for (let i = 0; i < n; i++) if (Y[i] >= lo && Y[i] <= hi) idx.push(i);
  return { idx, Y, sorted };
}

// proxy: {width, height, data} (RGBA 8-bit). Returns the analysis object (plain data, safe to post between threads).
export function analyse(proxy, { side = ANALYSIS_SIDE } = {}) {
  const img = downscale(proxy, side);
  const { width: w, height: h, data } = img;
  const n = w * h;
  const R = new Float32Array(n);
  const G = new Float32Array(n);
  const B = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) { R[i] = SRGB_TO_LINEAR[data[p]]; G[i] = SRGB_TO_LINEAR[data[p + 1]]; B[i] = SRGB_TO_LINEAR[data[p + 2]]; }

  // sample
  const k = Math.max(1, Math.ceil(Math.sqrt(n / SAMPLE_MAX)));
  const pts = [];
  for (let y = 0; y < h; y += k) for (let x = 0; x < w; x += k) pts.push(y * w + x);
  const sn = pts.length;
  const sample = new Float32Array(sn * 3);
  for (let i = 0; i < sn; i++) { sample[3 * i] = R[pts[i]]; sample[3 * i + 1] = G[pts[i]]; sample[3 * i + 2] = B[pts[i]]; }

  // trimmed statistics and cast
  const { idx, sorted } = trimmedSet(sample, sn);
  let mR = 0, mG = 0, mB = 0, ma = 0, mb = 0, mL = 0;
  const lab = [0, 0, 0];
  for (const i of idx) {
    mR += sample[3 * i]; mG += sample[3 * i + 1]; mB += sample[3 * i + 2];
    linearToLab(sample[3 * i], sample[3 * i + 1], sample[3 * i + 2], lab);
    mL += lab[0]; ma += lab[1]; mb += lab[2];
  }
  const m = Math.max(1, idx.length);
  const means = { r: mR / m, g: mG / m, b: mB / m };
  const castA = ma / m;
  const castB = mb / m;

  // veil: mean of the darkest 2 percent of the sample, per channel
  const order = Array.from({ length: sn }, (_, i) => i).sort((a, b) => (sample[3 * a] + sample[3 * a + 1] + sample[3 * a + 2]) - (sample[3 * b] + sample[3 * b + 1] + sample[3 * b + 2]));
  const nv = Math.max(1, Math.floor(sn * VEIL_FRACTION));
  const veil = [0, 0, 0];
  for (let j = 0; j < nv; j++) for (let c = 0; c < 3; c++) veil[c] += sample[3 * order[j] + c] / nv;

  // background light and transmission (dark channel prior on green and blue only, design 7 step 5)
  const dc = new Float32Array(n);
  for (let i = 0; i < n; i++) dc[i] = Math.min(G[i], B[i]);
  const dark = patchMin(dc, w, h, (K.dehazePatch - 1) >> 1);
  const darkSorted = Float32Array.from(dark).sort();
  const top = Math.max(16, Math.floor(n * 0.001));
  const thr = darkSorted[Math.max(0, n - top)];
  let bR = 0, bG = 0, bB = 0, cnt = 0;
  for (let i = 0; i < n && cnt < top; i++) if (dark[i] >= thr) { bR += R[i]; bG += G[i]; bB += B[i]; cnt++; }
  const bg = [bR / cnt, Math.max(1e-3, bG / cnt), Math.max(1e-3, bB / cnt)];
  const ratio = new Float32Array(n);
  for (let i = 0; i < n; i++) ratio[i] = Math.min(G[i] / bg[1], B[i] / bg[2]);
  const rmin = patchMin(ratio, w, h, (K.dehazePatch - 1) >> 1);
  const tdata = new Float32Array(n);
  let tsum = 0;
  for (let i = 0; i < n; i++) { const t = Math.min(1, Math.max(0.05, 1 - K.dehazeOmega * rmin[i])); tdata[i] = t; tsum += t; }
  const haze = 1 - tsum / n;

  // attenuation ratios with the veil removed (design 7.2 names the trimmed means and the 99th percentiles)
  const pc = (c, p) => percentileSorted(Float64Array.from({ length: sn }, (_, i) => sample[3 * i + c]).sort(), p);
  const safeRatio = (a, b) => (b > 1e-4 ? Math.max(0, a) / b : NaN);
  const rg = safeRatio(means.r - veil[0], means.g - veil[1]);
  const bgr = safeRatio(means.b - veil[2], means.g - veil[1]);
  const rg99 = safeRatio(pc(0, 0.99) - veil[0], pc(1, 0.99) - veil[1]);
  const bg99 = safeRatio(pc(2, 0.99) - veil[2], pc(1, 0.99) - veil[1]);

  const estimate = {
    castHueDeg: hueDegrees(castA, castB),
    castChroma: Math.hypot(castA, castB), // distance from neutral in Lab (a*, b*) units
    castA, castB,
    rg, bg: bgr, rg99, bg99,
    haze,
    means: { ...means },
    veil: veil.slice(),
    method: 'Trimmed means (5th to 95th lightness percentile) of the analysis image, veil of the darkest 2 percent removed; haze from an underwater dark-channel estimate.',
  };

  return {
    version: 1,
    width: w, height: h,
    sample, sampleCount: sn,
    means,
    background: bg,
    tmap: { width: w, height: h, data: tdata },
    estimate,
  };
}

// Auto-correct (design 7.1). Constants are starting values; they are tuned on the development set only and then frozen.
// M3: tuned on synthetic development seeds 1000 to 1039 (docs/DECISIONS.md B1-07). M7: re-tuned on the UIEB development split only, with the synthetic
// acceptance tests as a guard (eval/TUNING-PROTOCOL.md, eval/results/tuning-dev.json and tuning-guard.json; DECISIONS M7-10). Frozen in eval/params-frozen.json.
export const AUTO = Object.freeze({ redGain: 0.6, wbStrength: 0.75, levelsStrength: 0.5, clip: 0.005, hazeGain: 0.1, hazeCap: 0.7, contrast: 0.3, saturation: 0 });

export function autoCorrectState(analysis, auto = AUTO) {
  const { r, g } = analysis.means;
  let s = identityState();
  const red = g > 1e-4 ? Math.min(1, Math.max(0, ((g - r) / g) * auto.redGain)) : 0;
  s = setParam(s, 'red_recovery', red);
  s = setParam(s, 'wb_strength', auto.wbStrength);
  s = setParam(s, 'levels_clip_low', auto.clip);
  s = setParam(s, 'levels_clip_high', auto.clip);
  s = setParam(s, 'levels_strength', auto.levelsStrength);
  s = setParam(s, 'dehaze', Math.min(auto.hazeCap, Math.max(0, analysis.estimate.haze * auto.hazeGain)));
  s = setParam(s, 'contrast', auto.contrast);
  s = setParam(s, 'saturation', auto.saturation);
  return s;
}

// Plain-language lines for the readout (FR-15, NFR-03). Numbers are rounded for display only.
export function describeEstimate(e) {
  const hue = Math.round(e.castHueDeg);
  const strength = e.castChroma < 3 ? 'almost no' : e.castChroma < 8 ? 'a mild' : e.castChroma < 18 ? 'a clear' : 'a strong';
  let name = 'neutral';
  const h = e.castHueDeg;
  if (e.castChroma >= 3) {
    if (h >= 150 && h < 200) name = 'blue-green';
    else if (h >= 200 && h < 260) name = 'blue';
    else if (h >= 110 && h < 150) name = 'green';
    else if (h >= 260 && h < 340) name = 'purple-blue';
    else if (h >= 340 || h < 20) name = 'pink-red';
    else if (h >= 20 && h < 110) name = 'warm yellow-orange';
  }
  const pct = (x) => (Number.isFinite(x) ? `${Math.round(Math.abs(1 - x) * 100)} %` : 'unknown');
  const redLine = Number.isFinite(e.rg) ? (e.rg < 1 ? `Red is about ${pct(e.rg)} weaker than green.` : `Red is about ${pct(e.rg)} stronger than green.`) : 'Red to green ratio could not be estimated.';
  const blueLine = Number.isFinite(e.bg) ? (e.bg < 1 ? `Blue is about ${pct(e.bg)} weaker than green.` : `Blue is about ${pct(e.bg)} stronger than green.`) : 'Blue to green ratio could not be estimated.';
  return {
    summary: `The photo has ${strength} ${name} cast (hue ${hue} degrees). ${redLine}`,
    lines: [
      ['Cast hue', `${hue} degrees`],
      ['Cast strength', `${e.castChroma.toFixed(1)} (Lab distance from neutral)`],
      ['Red to green', Number.isFinite(e.rg) ? e.rg.toFixed(2) : 'n/a'],
      ['Blue to green', Number.isFinite(e.bg) ? e.bg.toFixed(2) : 'n/a'],
      ['Red to green, brightest pixels', Number.isFinite(e.rg99) ? e.rg99.toFixed(2) : 'n/a'],
      ['Blue to green, brightest pixels', Number.isFinite(e.bg99) ? e.bg99.toFixed(2) : 'n/a'],
      ['Haze', `${Math.round(e.haze * 100)} %`],
    ],
    blueLine,
    method: e.method,
  };
}

// ---- Lab statistics and reference matching (design 9.2, FR-19) ----
// Per-channel mean and standard deviation of L*, a*, b* over the values between the 2nd and 98th percentile of each channel. img is {width, height, data}.
export function labStats(img, { lo = 0.02, hi = 0.98, maxSamples = 120000 } = {}) {
  const n = img.width * img.height;
  const stride = Math.max(1, Math.ceil(n / maxSamples));
  const cnt = Math.ceil(n / stride);
  const ch = [new Float64Array(cnt), new Float64Array(cnt), new Float64Array(cnt)];
  const lab = [0, 0, 0];
  let k = 0;
  for (let i = 0; i < n; i += stride, k++) {
    const p = i * 4;
    linearToLab(SRGB_TO_LINEAR[img.data[p]], SRGB_TO_LINEAR[img.data[p + 1]], SRGB_TO_LINEAR[img.data[p + 2]], lab);
    ch[0][k] = lab[0]; ch[1][k] = lab[1]; ch[2][k] = lab[2];
  }
  const mean = [0, 0, 0], std = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const v = ch[c].subarray(0, k).slice().sort();
    const a = Math.floor(lo * (k - 1)), b = Math.ceil(hi * (k - 1));
    let s = 0, m = 0;
    for (let i = a; i <= b; i++) { s += v[i]; m++; }
    const mu = s / m;
    let q = 0;
    for (let i = a; i <= b; i++) q += (v[i] - mu) ** 2;
    mean[c] = mu; std[c] = Math.sqrt(q / m);
  }
  return { mean, std };
}
const round4 = (x) => Math.round(x * 10000) / 10000;
const clampTo = (x, a, b) => Math.min(b, Math.max(a, x));
// colour_match parameters that move the image statistics to the reference statistics (design 9.2). scale = clamp(std_ref / std_img, 0.5, 2),
// shift = mean_ref - scale * mean_img (clamped to the schema ranges). Strength 0.8 by default so the result is visible and adjustable.
export function colourMatchFromStats(img, ref, strength = 0.8) {
  const SH = [[-50, 50], [-60, 60], [-60, 60]];
  const lab_scale = [0, 0, 0], lab_shift = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const s = img.std[c] > 1e-3 ? clampTo(ref.std[c] / img.std[c], 0.5, 2) : 1;
    lab_scale[c] = round4(s);
    lab_shift[c] = round4(clampTo(ref.mean[c] - s * img.mean[c], SH[c][0], SH[c][1]));
  }
  return { strength, lab_scale, lab_shift };
}
