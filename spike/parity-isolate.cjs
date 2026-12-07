'use strict';
// M0 item 5, isolation step: feed the EXACT browser-preprocessed tensors (pixel_values, input_ids, attention_mask saved by run-models.cjs) to the frozen uint8 files in Node.
// This separates model numerics (quantisation, ORT version, backend) from preprocessing (browser canvas resize versus Node sharp resize).
// Writes logs/m0-parity-isolated.json. Also reports mask-area statistics, because IoU of near-empty masks is unstable.
const fs = require('fs'); const path = require('path');
const T = require('@huggingface/transformers');
const { writeLog } = require('./lib/harness.cjs');
const TMP = path.join(__dirname, 'tmp'); const OUT = path.join(TMP, 'out');
const IMAGES = Array.from({ length: 10 }, (_, i) => 'ext' + String(i + 1).padStart(2, '0') + '.jpg');
const PROMPTS = ['water', 'a fish', 'a diver', 'coral', 'sand', 'the sky'];
T.env.allowRemoteModels = false; T.env.allowLocalModels = true; T.env.localModelPath = path.join(__dirname, 'models') + path.sep;
const f32 = (f) => { const b = fs.readFileSync(f); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
function ranks(a) { const n = a.length; const idx = new Uint32Array(n); for (let i = 0; i < n; i++) idx[i] = i; idx.sort((i, j) => a[i] - a[j]); const r = new Float64Array(n); let i = 0; while (i < n) { let j = i; while (j + 1 < n && a[idx[j + 1]] === a[idx[i]]) j++; const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k]] = avg; i = j + 1; } return r; }
function pearson(x, y) { const n = x.length; let mx = 0, my = 0; for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; } mx /= n; my /= n; let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; } return sxy / Math.sqrt(sxx * syy); }
const spearman = (a, b) => pearson(ranks(a), ranks(b));
const t32 = (o) => { const b = Buffer.from(o.data, 'base64'); return new T.Tensor('float32', new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), o.dims); };
const t64 = (o) => new T.Tensor('int64', BigInt64Array.from(o.data.map(BigInt)), o.dims);
(async () => {
  const res = { note: 'Node onnxruntime-node ' + require('onnxruntime-node/package.json').version + ' CPU on browser-preprocessed tensors', depth: {}, clipseg: {} };
  const dp = await T.AutoModelForDepthEstimation.from_pretrained('onnx-community/depth-anything-v2-small', { dtype: 'uint8', device: 'cpu' });
  const cs = await T.CLIPSegForImageSegmentation.from_pretrained('Xenova/clipseg-rd64-refined', { dtype: 'uint8', device: 'cpu' });
  const nodeDepth = {}, nodeClip = {};
  for (const img of IMAGES) {
    const di = path.join(TMP, 'inputs-depth', img + '.json'); if (fs.existsSync(di)) { const inp = JSON.parse(fs.readFileSync(di, 'utf8')); const o = await dp({ pixel_values: t32(inp.pixel_values) }); nodeDepth[img] = o.predicted_depth.data; }
    const ci = path.join(TMP, 'inputs-clipseg', img + '.json'); if (fs.existsSync(ci)) { const inp = JSON.parse(fs.readFileSync(ci, 'utf8')); const o = await cs({ pixel_values: t32(inp.pixel_values), input_ids: t64(inp.input_ids), attention_mask: t64(inp.attention_mask) }); nodeClip[img] = o.logits.data; }
  }
  for (const c of ['depth-uint8-wasm', 'depth-q4f16-webgpu', 'depth-uint8-webgpu', 'depth-q4f16-wasm']) {
    if (!fs.existsSync(path.join(OUT, c))) continue; const per = [];
    for (const img of IMAGES) { if (!nodeDepth[img]) continue; const b = f32(path.join(OUT, c, img + '.f32')); if (b.length !== nodeDepth[img].length) { per.push({ img, error: 'length' }); continue; } per.push({ img, spearman: spearman(nodeDepth[img], b) }); }
    const ok = per.filter((p) => p.spearman !== undefined); if (!ok.length) continue;
    res.depth[c] = { n: ok.length, minSpearman: Math.min(...ok.map((p) => p.spearman)), meanSpearman: mean(ok.map((p) => p.spearman)), gate: ok.length === 10 && ok.every((p) => p.spearman >= 0.95), per };
  }
  const N = 352 * 352;
  for (const c of ['clipseg-uint8-wasm', 'clipseg-q4f16-wasm', 'clipseg-uint8-webgpu']) {
    if (!fs.existsSync(path.join(OUT, c))) continue; const per = []; const all = []; const allLarge = [];
    for (const img of IMAGES) {
      if (!nodeClip[img]) continue; const b = f32(path.join(OUT, c, img + '.f32')); const a = nodeClip[img]; if (a.length !== b.length) continue;
      const row = { img, prompts: [] };
      for (let k = 0; k < PROMPTS.length; k++) { let inter = 0, uni = 0, areaA = 0; for (let i = k * N; i < (k + 1) * N; i++) { const x = a[i] > 0, y = b[i] > 0; if (x) areaA++; if (x && y) inter++; if (x || y) uni++; } const iou = uni ? inter / uni : null; const area = areaA / N; row.prompts.push({ p: PROMPTS[k], iou, areaFrac: +area.toFixed(4) }); if (iou !== null) { all.push(iou); if (area >= 0.01) allLarge.push(iou); } }
      row.logitPearson = pearson(a, b); per.push(row);
    }
    if (!per.length) continue;
    res.clipseg[c] = { n: per.length, meanIoU_allNonEmpty: mean(all), pairs: all.length, meanIoU_masksAtLeast1pct: allLarge.length ? mean(allLarge) : null, pairsAtLeast1pct: allLarge.length, minLogitPearson: Math.min(...per.map((p) => p.logitPearson)), per };
  }
  // Same comparison for the end-to-end (Node-preprocessed) outputs from parity.cjs, with the 1 % area filter, for the report
  writeLog('m0-parity-isolated.json', res);
  const brief = {}; for (const [k, v] of Object.entries(res.depth)) brief[k] = { n: v.n, min: +v.minSpearman.toFixed(4), mean: +v.meanSpearman.toFixed(4), gate: v.gate };
  for (const [k, v] of Object.entries(res.clipseg)) brief[k] = { n: v.n, meanIoU: +v.meanIoU_allNonEmpty.toFixed(3), meanIoU1pct: v.meanIoU_masksAtLeast1pct && +v.meanIoU_masksAtLeast1pct.toFixed(3), pairs1pct: v.pairsAtLeast1pct, minPearson: +v.minLogitPearson.toFixed(4) };
  console.log(JSON.stringify(brief, null, 1)); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
