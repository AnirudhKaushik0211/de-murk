// Change report (design 19, FR-16, AC-11): what an edit did, measured on the analysis proxy and written in plain language.
// Inputs are the original proxy P0, the edited proxy P1 (same size), the provenance map, the EditState, optional masks and the water-colour estimate.
// Every number is computed here from pixels; the sentences are templates keyed by parameter. Nothing in this module changes pixels.
import { SRGB_TO_LINEAR, linearToLab, ciede2000, hueDegrees } from '../core/colour.mjs';
import { PARAMS, getParam, identityState } from '../core/schema.mjs';
import { describeEstimate } from './analyse.mjs';
import { sampleAt } from './masks.mjs';
export const REPORT_MAX_SAMPLES = 600000;
export const FAITHFUL_TEXT = 'No pixels were generated. Every pixel is the original pixel with colour and brightness adjusted by the parameters above.';
const ACCURACY_LIMITS = [
  'Computed on a reduced copy of the photo (at most 1600 px on the long side), not on the full-resolution file.',
  'Colour difference (CIEDE2000) is a perceptual distance for small differences. It is less reliable for the large shifts typical of underwater correction.',
  'Per-mask values depend on how well the mask fits the subject.',
  'The structure indicator is a sanity check that edges were not moved or invented. It is not a guarantee.',
];
function histograms(img) {
  const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), l = new Uint32Array(256);
  const d = img.data;
  const n = img.width * img.height;
  let lowV = 0, highV = 0;
  const lab = [0, 0, 0];
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const R = d[p], G = d[p + 1], B = d[p + 2];
    r[R]++; g[G]++; b[B]++;
    if (R === 0) lowV++; else if (R === 255) highV++;
    if (G === 0) lowV++; else if (G === 255) highV++;
    if (B === 0) lowV++; else if (B === 255) highV++;
    linearToLab(SRGB_TO_LINEAR[R], SRGB_TO_LINEAR[G], SRGB_TO_LINEAR[B], lab);
    l[Math.min(255, Math.max(0, Math.round((lab[0] * 255) / 100)))]++;
  }
  const total = n * 3;
  return { hist: { r: Array.from(r), g: Array.from(g), b: Array.from(b), l: Array.from(l) }, clip: { low: lowV / total, high: highV / total } };
}
// SSIM of the gradient-magnitude maps of lightness, over 8 x 8 blocks (design 19, structure-preservation indicator).
function gradientMap(img) {
  const { width: w, height: h, data } = img;
  const Y = new Float32Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) Y[i] = 0.2126729 * SRGB_TO_LINEAR[data[p]] + 0.7151522 * SRGB_TO_LINEAR[data[p + 1]] + 0.072175 * SRGB_TO_LINEAR[data[p + 2]];
  const G = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const xa = Math.max(0, x - 1), xb = Math.min(w - 1, x + 1), ya = Math.max(0, y - 1), yb = Math.min(h - 1, y + 1);
    G[y * w + x] = Math.hypot(Y[y * w + xb] - Y[y * w + xa], Y[yb * w + x] - Y[ya * w + x]);
  }
  return G;
}
export function structureSsim(p0, p1) {
  const w = p0.width, h = p0.height;
  const A = gradientMap(p0), B = gradientMap(p1);
  const C1 = 1e-4, C2 = 9e-4;
  let sum = 0, cnt = 0;
  for (let by = 0; by + 8 <= h; by += 8) for (let bx = 0; bx + 8 <= w; bx += 8) {
    let ma = 0, mb = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = (by + y) * w + bx + x; ma += A[i]; mb += B[i]; }
    ma /= 64; mb /= 64;
    let va = 0, vb = 0, cv = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = (by + y) * w + bx + x; va += (A[i] - ma) ** 2; vb += (B[i] - mb) ** 2; cv += (A[i] - ma) * (B[i] - mb); }
    va /= 63; vb /= 63; cv /= 63;
    sum += ((2 * ma * mb + C1) * (2 * cv + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
    cnt++;
  }
  return cnt ? sum / cnt : 1;
}
const GRID_NAMES = ['top left', 'top centre', 'top right', 'middle left', 'centre', 'middle right', 'bottom left', 'bottom centre', 'bottom right'];
function acc() { return { n: 0, dE: 0, dL: 0, dC: 0, dH: 0 }; }
function addTo(a, dE, dL, dC, dH) { a.n++; a.dE += dE; a.dL += dL; a.dC += dC; a.dH += dH; }
function row(name, kind, a, total) {
  const n = Math.max(1, a.n);
  return { name, kind, pixels: a.n, share: a.n / total, dE00: a.n ? a.dE / n : 0, dL: a.n ? a.dL / n : 0, dChroma: a.n ? a.dC / n : 0, dHueDeg: a.n ? a.dH / n : 0 };
}
// masks: [{label, data, w, h}] used for the per-mask rows. Pixels belong to a mask where its value is at least 128.
function colourDifference(p0, p1, masks) {
  const w = p0.width, h = p0.height;
  const stride = Math.max(1, Math.ceil(Math.sqrt((w * h) / REPORT_MAX_SAMPLES)));
  const all = acc();
  const grid = GRID_NAMES.map(acc);
  const mrows = masks.map(acc);
  const rest = acc();
  const resampled = masks.map((m) => (m.w === w && m.h === h ? null : Float32Array.from(m.data, (z) => z / 255)));
  const a = [0, 0, 0], b = [0, 0, 0];
  let total = 0;
  for (let y = 0; y < h; y += stride) for (let x = 0; x < w; x += stride) {
    const p = (y * w + x) * 4;
    linearToLab(SRGB_TO_LINEAR[p0.data[p]], SRGB_TO_LINEAR[p0.data[p + 1]], SRGB_TO_LINEAR[p0.data[p + 2]], a);
    linearToLab(SRGB_TO_LINEAR[p1.data[p]], SRGB_TO_LINEAR[p1.data[p + 1]], SRGB_TO_LINEAR[p1.data[p + 2]], b);
    const dE = ciede2000(a[0], a[1], a[2], b[0], b[1], b[2]);
    const dL = b[0] - a[0];
    const dC = Math.hypot(b[1], b[2]) - Math.hypot(a[1], a[2]);
    let dH = 0;
    if (Math.hypot(a[1], a[2]) > 1 && Math.hypot(b[1], b[2]) > 1) { dH = hueDegrees(b[1], b[2]) - hueDegrees(a[1], a[2]); if (dH > 180) dH -= 360; else if (dH < -180) dH += 360; }
    total++;
    addTo(all, dE, dL, dC, dH);
    addTo(grid[Math.min(2, Math.floor((y * 3) / h)) * 3 + Math.min(2, Math.floor((x * 3) / w))], dE, dL, dC, dH);
    let inAny = false;
    masks.forEach((m, k) => {
      const v = resampled[k] === null ? m.data[y * w + x] : 255 * sampleAt(resampled[k], m.w, m.h, x, y, w, h);
      if (v >= 128) { addTo(mrows[k], dE, dL, dC, dH); inAny = true; }
    });
    if (!inAny) addTo(rest, dE, dL, dC, dH);
  }
  const rows = [row('Whole image', 'all', all, total)];
  if (masks.length) {
    masks.forEach((m, k) => rows.push(row(`Mask: ${m.label}`, 'mask', mrows[k], total)));
    rows.push(row('Everything else', 'rest', rest, total));
  } else grid.forEach((g, k) => rows.push(row(`Grid: ${GRID_NAMES[k]}`, 'grid', g, total)));
  return { sampledEvery: stride, samples: total, rows };
}
const pct = (x) => `${Math.round(x * 100)} %`;
const signed = (x, d = 2) => `${x >= 0 ? '+' : '-'}${Math.abs(x).toFixed(d)}`;
// Plain-language sentence for one parameter, or null when it is at its default. `est` is the water-colour estimate of the original photo.
function sentenceFor(p, v, est) {
  const weak = est && Number.isFinite(est.rg) && est.rg < 1 ? `, because red looked about ${Math.round((1 - est.rg) * 100)} % weaker than green` : '';
  switch (p.id) {
    case 'red_recovery':
      return v > 0 ? `Red recovery ${signed(v)}: red was boosted where green was strong${weak}.` : `Red reduction ${signed(v)}: red was scaled down to ${Math.round((1 + 0.5 * v) * 100)} % of its level.`;
    case 'wb_strength': return `White balance ${pct(v)}: each colour channel was scaled so the average colour moves ${pct(v)} of the way to neutral grey${est ? ` (${describeEstimate(est).summary.split(' (hue')[0].replace('The photo has ', 'the photo had ')})` : ''}.`;
    case 'wb_temp': return `Temperature ${signed(v)}: the colour balance was shifted ${v > 0 ? 'warmer, towards orange' : 'cooler, towards blue'}.`;
    case 'wb_tint': return `Tint ${signed(v)}: the colour balance was shifted ${v > 0 ? 'towards magenta, removing green' : 'towards green'}.`;
    case 'levels_strength': return `Channel stretch ${pct(v)}: each colour channel was stretched towards the full range.`;
    case 'levels_clip_low': return `Stretch clip, dark end ${(v * 100).toFixed(1)} %: that share of the darkest pixels was ignored when stretching.`;
    case 'levels_clip_high': return `Stretch clip, bright end ${(v * 100).toFixed(1)} %: that share of the brightest pixels was ignored when stretching.`;
    case 'dehaze': return `Dehaze ${pct(v)}: the milky veil was reduced${est && est.haze > 0 ? `; the photo looked about ${Math.round(est.haze * 100)} % hazy` : ''}.`;
    case 'exposure': return `Exposure ${signed(v)} EV: the photo was made ${v > 0 ? 'brighter' : 'darker'} by ${Math.abs(v).toFixed(2)} stops.`;
    case 'contrast': return `Contrast ${signed(v)}: lightness contrast was ${v > 0 ? 'raised' : 'lowered'} with colour kept.`;
    case 'saturation': return `Saturation ${signed(v)}: colour strength was ${v > 0 ? 'raised' : 'lowered'}; near-greys and highlights were protected.`;
    default: return null;
  }
}
export function parameterSentences(state, est, depth = null) {
  const out = [];
  const id = identityState();
  for (const p of PARAMS) {
    const v = getParam(state, p.id);
    if (v === getParam(id, p.id)) continue;
    out.push({ id: p.id, label: p.label, value: v, sentence: sentenceFor(p, v, est) });
  }
  const cm = state.global.colour_match;
  if (cm) out.push({ id: 'colour_match', label: 'Reference match', value: cm.strength, sentence: `Reference match ${pct(cm.strength)}: the colour statistics (average and spread of lightness, green-red and blue-yellow) were moved ${pct(cm.strength)} of the way towards the reference photo.` });
  state.regions.forEach((r, i) => {
    const ops = Object.entries(r.ops).filter(([, v]) => v !== 0).map(([k, v]) => `${k.replace('_', ' ')} ${signed(v)}`);
    out.push({ id: `region-${i + 1}`, label: `Region ${i + 1}`, value: null, sentence: `Region ${i + 1} (mask "${r.mask}", feather ${r.feather} px): ${ops.length ? ops.join(', ') : 'no operations'}. It is applied on top of the whole-photo result, in list order.` });
  });
  if (state.use_depth) {
    const used = !!(depth && depth.used);
    out.push({ id: 'use_depth', label: 'Depth', value: used, sentence: used ? 'Depth-aided estimate was used: the haze removal followed the distance of each part of the scene, with a separate fade per colour channel.' : `Depth was switched on but not used${depth && depth.reason ? ': ' + depth.reason : ''}. The estimate without depth was used.` });
  }
  return out;
}
// Statement used when the generative mode (Wide) made pixels: names every generated region with its area. generated: [{x, y, width, height, areaPercent}] in full-size pixels.
export function generatedStatement(generated) {
  const list = generated.map((g, i) => `region ${i + 1} (${g.width} by ${g.height} pixels at ${g.x}, ${g.y}; ${g.areaPercent.toFixed(1)} % of the photo)`).join('; ');
  return `Some pixels were created by the object-removal model (generative mode), not taken from the photo: ${list || 'see the regions below'}. Every other pixel is the original pixel with colour and brightness adjusted by the parameters above. Generated pixels are plausible, not true, and are unsuitable for evidence or scientific use.`;
}
// Builds the report object (plain JSON-safe data).
export function computeReport({ p0, p1, provenance = null, state, estimate = null, depth = null, masks = [], name = '', fullWidth = 0, fullHeight = 0, generated = [] }) {
  const h0 = histograms(p0);
  const h1 = histograms(p1);
  const gen = provenance && provenance.length ? provenance.reduce((s, v) => s + (v ? 1 : 0), 0) / provenance.length : 0;
  const used = masks.filter((m) => m && m.data);
  const diff = colourDifference(p0, p1, used);
  const sentences = parameterSentences(state, estimate, depth);
  return {
    v: 1,
    image: { name, width: fullWidth || p0.width, height: fullHeight || p0.height, analysedWidth: p0.width, analysedHeight: p0.height },
    histograms: { bins: 256, before: h0.hist, after: h1.hist },
    clipping: { before: h0.clip, after: h1.clip },
    colourDifference: diff,
    parameters: sentences,
    provenance: { generatedFraction: gen, regions: generated, statement: gen === 0 ? FAITHFUL_TEXT : generatedStatement(generated) },
    structure: { ssim: structureSsim(p0, p1), note: 'Structure preserved (indicator, not a guarantee)' },
    estimate: estimate ? describeEstimate(estimate).summary : null,
    limits: ACCURACY_LIMITS,
  };
}
// ---- export formats (FR-22) ----
export function reportToJson(report) { return JSON.stringify(report, null, 1); }
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u0022/g, '&quot;');
export function binTo(hist, bins = 64) {
  const out = new Array(bins).fill(0);
  const k = hist.length / bins;
  for (let i = 0; i < hist.length; i++) out[Math.floor(i / k)] += hist[i];
  return out;
}
// Inline SVG for one channel: before as a grey outline, after as a coloured outline. Presentation attributes only (no style, no script).
export function histogramSvg(before, after, colour, label, { width = 256, height = 80 } = {}) {
  const a = binTo(before), b = binTo(after);
  const peak = Math.max(1, ...a, ...b);
  const path = (v) => v.map((x, i) => `${i === 0 ? 'M' : 'L'}${((i / (v.length - 1)) * width).toFixed(1)} ${(height - (x / peak) * (height - 4) - 1).toFixed(1)}`).join(' ');
  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}"><rect width="${width}" height="${height}" fill="#ffffff" stroke="#b7c6cf"/><path d="${path(a)}" fill="none" stroke="#6b7a84" stroke-width="1.5" stroke-dasharray="4 3"/><path d="${path(b)}" fill="none" stroke="${colour}" stroke-width="2"/></svg>`;
}
export const HIST_CHANNELS = [['r', 'Red', '#b00020'], ['g', 'Green', '#0b6b2f'], ['b', 'Blue', '#1a4fb4'], ['l', 'Lightness', '#222222']];
// A self-contained HTML document. No script, no style element, no external reference: it passes a "default-src 'none'" policy when opened from a file.
export function reportToHtml(report) {
  const r = report;
  const f = (x, d = 2) => Number(x).toFixed(d);
  const hist = HIST_CHANNELS.map(([k, n, c]) => `<figure><figcaption>${n}</figcaption>${histogramSvg(r.histograms.before[k], r.histograms.after[k], c, `${n} histogram, before (dashed) and after (solid)`)}</figure>`).join('\n');
  const rows = r.colourDifference.rows.map((x) => `<tr><th scope="row">${esc(x.name)}</th><td>${f(x.share * 100, 1)} %</td><td>${f(x.dE00)}</td><td>${f(x.dL)}</td><td>${f(x.dChroma)}</td><td>${f(x.dHueDeg, 1)}</td></tr>`).join('\n');
  const params = r.parameters.length ? r.parameters.map((p) => `<li>${esc(p.sentence)}</li>`).join('\n') : '<li>No settings were changed from the original.</li>';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'">
<title>Change report: ${esc(r.image.name || 'photo')}</title></head><body>
<h1>Change report</h1>
<p>Photo: ${esc(r.image.name || 'unnamed')}, ${r.image.width} by ${r.image.height} pixels. Measured on a copy of ${r.image.analysedWidth} by ${r.image.analysedHeight} pixels.</p>
<h2>What changed</h2>
<ul>
${params}
</ul>
<h2>Generated pixels</h2>
<p><strong>Generated pixels: ${f(r.provenance.generatedFraction * 100, 1)} %.</strong> ${esc(r.provenance.statement)}</p>
<h2>Histograms, before (dashed) and after (solid)</h2>
${hist}
<p>Clipped colour values (at 0 or 255): before ${f(r.clipping.before.low * 100, 2)} % dark and ${f(r.clipping.before.high * 100, 2)} % bright, after ${f(r.clipping.after.low * 100, 2)} % dark and ${f(r.clipping.after.high * 100, 2)} % bright.</p>
<h2>Colour difference by region (CIEDE2000)</h2>
<table border="1" cellpadding="4"><caption>Mean change per region, original to edited</caption>
<thead><tr><th scope="col">Region</th><th scope="col">Share of photo</th><th scope="col">Mean &Delta;E00</th><th scope="col">Mean &Delta;L*</th><th scope="col">Mean &Delta;chroma</th><th scope="col">Mean &Delta;hue (degrees)</th></tr></thead>
<tbody>
${rows}
</tbody></table>
<p>Structure preserved: ${f(r.structure.ssim)} (an indicator, not a guarantee).</p>
<h2>Limits of this report</h2>
<ul>
${r.limits.map((l) => `<li>${esc(l)}</li>`).join('\n')}
</ul>
</body></html>
`;
}
