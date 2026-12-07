'use strict';
// M0 item 5: q4f16-versus-uint8 parity gate (design 4.5). Runs the FROZEN uint8 files in Node (onnxruntime-node CPU provider) on the exact RGBA pixels the browser decoded,
// then compares with the browser outputs saved by run-models.cjs. Depth: Spearman. CLIPSeg: mask IoU at sigmoid 0.5 (logit > 0).
// Run after run-models.cjs. Reads spike/tmp/pix and spike/tmp/out; writes logs/m0-parity.json and spike/tmp/out/node-*.
const fs = require('fs'); const path = require('path');
const T = require('@huggingface/transformers');
const { writeLog } = require('./lib/harness.cjs');
const TMP = path.join(__dirname, 'tmp'); const PIX = path.join(TMP, 'pix'); const OUT = path.join(TMP, 'out');
const IMAGES = Array.from({ length: 10 }, (_, i) => 'ext' + String(i + 1).padStart(2, '0') + '.jpg');
const PROMPTS = ['water', 'a fish', 'a diver', 'coral', 'sand', 'the sky'];
T.env.allowRemoteModels = false; T.env.allowLocalModels = true; T.env.localModelPath = path.join(__dirname, 'models') + path.sep;
const f32 = (f) => { const b = fs.readFileSync(f); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const raw = (img) => { const p = JSON.parse(fs.readFileSync(path.join(PIX, img + '.json'), 'utf8')); return new T.RawImage(new Uint8ClampedArray(Buffer.from(p.rgba, 'base64')), p.w, p.h, 4).rgb(); };
function ranks(a) { const n = a.length; const idx = new Uint32Array(n); for (let i = 0; i < n; i++) idx[i] = i; idx.sort((i, j) => a[i] - a[j]); const r = new Float64Array(n); let i = 0; while (i < n) { let j = i; while (j + 1 < n && a[idx[j + 1]] === a[idx[i]]) j++; const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k]] = avg; i = j + 1; } return r; }
function pearson(x, y) { const n = x.length; let mx = 0, my = 0; for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; } mx /= n; my /= n; let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; } return sxy / Math.sqrt(sxx * syy); }
const spearman = (a, b) => pearson(ranks(a), ranks(b));
function iou(a, b, off, n) { let inter = 0, uni = 0; for (let i = 0; i < n; i++) { const x = a[off + i] > 0, y = b[off + i] > 0; if (x && y) inter++; if (x || y) uni++; } return uni === 0 ? null : inter / uni; }

async function nodeDepth(dtype) {
  const id = 'onnx-community/depth-anything-v2-small'; const proc = await T.AutoProcessor.from_pretrained(id);
  const t0 = Date.now(); const model = await T.AutoModelForDepthEstimation.from_pretrained(id, { dtype, device: 'cpu' }); const loadMs = Date.now() - t0;
  const dir = path.join(OUT, 'node-depth-' + dtype); fs.mkdirSync(dir, { recursive: true }); const times = [];
  for (const img of IMAGES) { const t = Date.now(); const inp = await proc(raw(img)); const o = await model(inp); times.push(Date.now() - t); fs.writeFileSync(path.join(dir, img + '.f32'), Buffer.from(o.predicted_depth.data.buffer, o.predicted_depth.data.byteOffset, o.predicted_depth.data.byteLength)); }
  return { loadMs, firstMs: times[0], medianMsExclFirst: median(times.slice(1)) };
}
async function nodeClipseg(dtype) {
  const id = 'Xenova/clipseg-rd64-refined'; const tok = await T.AutoTokenizer.from_pretrained(id); const proc = await T.AutoProcessor.from_pretrained(id);
  const t0 = Date.now(); const model = await T.CLIPSegForImageSegmentation.from_pretrained(id, { dtype, device: 'cpu' }); const loadMs = Date.now() - t0;
  const dir = path.join(OUT, 'node-clipseg-' + dtype); fs.mkdirSync(dir, { recursive: true }); const times = [];
  for (const img of IMAGES) { const t = Date.now(); const text = tok(PROMPTS, { padding: true, truncation: true }); const pix = await proc(Array(PROMPTS.length).fill(raw(img))); const o = await model({ ...text, ...pix }); times.push(Date.now() - t); const d = o.logits.data; fs.writeFileSync(path.join(dir, img + '.f32'), Buffer.from(d.buffer, d.byteOffset, d.byteLength)); }
  return { loadMs, firstMs: times[0], medianMsExclFirst: median(times.slice(1)) };
}
async function nodeMinilm() {
  const ex = await T.pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', { dtype: 'q8', device: 'cpu' });
  const S = ['make the water look clearer', 'less green please', 'brighten the shadows a bit', 'remove the diver from the picture', 'a recipe for tomato soup', 'warmer colours', 'undo that', 'increase contrast a lot'];
  const o = await ex(S, { pooling: 'mean', normalize: true }); fs.mkdirSync(path.join(OUT, 'node-minilm'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'node-minilm', 'emb.f32'), Buffer.from(o.data.buffer, o.data.byteOffset, o.data.byteLength)); return { dims: o.dims };
}
const have = (d) => fs.existsSync(path.join(OUT, d));
function cmpDepth(refDir, tstDir) {
  const per = IMAGES.map((img) => { const a = f32(path.join(OUT, refDir, img + '.f32')), b = f32(path.join(OUT, tstDir, img + '.f32')); if (a.length !== b.length) return { image: img, error: 'length ' + a.length + ' vs ' + b.length }; return { image: img, n: a.length, spearman: spearman(a, b), pearson: pearson(a, b) }; });
  const ok = per.filter((p) => p.spearman !== undefined);
  return { per, minSpearman: Math.min(...ok.map((p) => p.spearman)), meanSpearman: mean(ok.map((p) => p.spearman)), gate_min_ge_0_95: ok.length === 10 && ok.every((p) => p.spearman >= 0.95), gate_mean_ge_0_95: mean(ok.map((p) => p.spearman)) >= 0.95 };
}
function cmpClip(refDir, tstDir) {
  const n = 352 * 352; const per = IMAGES.map((img) => {
    const a = f32(path.join(OUT, refDir, img + '.f32')), b = f32(path.join(OUT, tstDir, img + '.f32')); if (a.length !== b.length) return { image: img, error: 'length mismatch' };
    const ious = PROMPTS.map((p, k) => iou(a, b, k * n, n)); const valid = ious.filter((x) => x !== null);
    let maxd = 0; for (let i = 0; i < a.length; i++) maxd = Math.max(maxd, Math.abs(a[i] - b[i]));
    return { image: img, iouPerPrompt: ious.map((x) => (x === null ? null : Math.round(x * 1000) / 1000)), meanIoU: valid.length ? mean(valid) : null, emptyBothPrompts: ious.length - valid.length, logitPearson: pearson(a, b), maxAbsLogitDiff: maxd };
  });
  const ok = per.filter((p) => p.meanIoU !== null && p.meanIoU !== undefined); const allPairs = per.flatMap((p) => (p.iouPerPrompt || []).filter((x) => x !== null));
  return { per, meanOfImageMeans: mean(ok.map((p) => p.meanIoU)), minImageMean: Math.min(...ok.map((p) => p.meanIoU)), pairs: allPairs.length, pairsGe090: allPairs.filter((x) => x >= 0.9).length, gate_every_image_mean_ge_0_90: ok.length === 10 && ok.every((p) => p.meanIoU >= 0.9), gate_overall_mean_ge_0_90: mean(allPairs) >= 0.9, overallMeanIoU: mean(allPairs) };
}
(async () => {
  const res = { node: process.version, transformers: T.env.version, ort_node: require('onnxruntime-node/package.json').version, images: IMAGES, prompts: PROMPTS, nodeRuns: {}, depth: {}, clipseg: {}, minilm: {} };
  const attempt = async (key, fn) => { try { res.nodeRuns[key] = await fn(); } catch (e) { res.nodeRuns[key] = { error: String(e.message || e).slice(0, 300) }; } };
  await attempt('depth-uint8', () => nodeDepth('uint8'));
  await attempt('clipseg-uint8', () => nodeClipseg('uint8'));
  await attempt('depth-q4f16', () => nodeDepth('q4f16'));
  await attempt('clipseg-q4f16', () => nodeClipseg('q4f16'));
  await attempt('minilm-q8', () => nodeMinilm());
  const dpRef = 'node-depth-uint8', csRef = 'node-clipseg-uint8';
  for (const c of ['depth-q4f16-webgpu', 'depth-uint8-wasm', 'depth-uint8-webgpu', 'depth-q4f16-wasm']) if (have(dpRef) && have(c)) res.depth[c + ' vs node-uint8'] = cmpDepth(dpRef, c);
  if (have('node-depth-q4f16') && have('depth-q4f16-webgpu')) res.depth['depth-q4f16-webgpu vs node-q4f16'] = cmpDepth('node-depth-q4f16', 'depth-q4f16-webgpu');
  for (const c of ['clipseg-q4f16-webgpu', 'clipseg-uint8-wasm', 'clipseg-uint8-webgpu', 'clipseg-q4f16-wasm']) if (have(csRef) && have(c)) res.clipseg[c + ' vs node-uint8'] = cmpClip(csRef, c);
  if (have('node-clipseg-q4f16') && have('clipseg-q4f16-webgpu')) res.clipseg['clipseg-q4f16-webgpu vs node-q4f16'] = cmpClip('node-clipseg-q4f16', 'clipseg-q4f16-webgpu');
  if (have('node-minilm') && have('minilm-q8-wasm')) { const a = f32(path.join(OUT, 'node-minilm', 'emb.f32')), b = f32(path.join(OUT, 'minilm-q8-wasm', 'emb.f32')); let md = 0; for (let i = 0; i < a.length; i++) md = Math.max(md, Math.abs(a[i] - b[i])); const cos = []; for (let s = 0; s < 8; s++) { let d = 0; for (let i = 0; i < 384; i++) d += a[s * 384 + i] * b[s * 384 + i]; cos.push(d); } res.minilm = { maxAbsDiff: md, minCosine: Math.min(...cos) }; }
  writeLog('m0-parity.json', res);
  const brief = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.minSpearman !== undefined ? { minSpearman: +v.minSpearman.toFixed(4), meanSpearman: +v.meanSpearman.toFixed(4), gateMin: v.gate_min_ge_0_95 } : { meanOfImageMeans: +v.meanOfImageMeans.toFixed(4), minImageMean: +v.minImageMean.toFixed(4), overall: +v.overallMeanIoU.toFixed(4), gateEvery: v.gate_every_image_mean_ge_0_90, gateOverall: v.gate_overall_mean_ge_0_90 }]));
  console.log(JSON.stringify({ nodeRuns: res.nodeRuns, depth: brief(res.depth), clipseg: brief(res.clipseg), minilm: res.minilm }, null, 1));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
