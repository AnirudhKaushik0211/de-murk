// Depth for arm A4 in Node (eval-plan 4, design 4.5): onnx-community/depth-anything-v2-small onnx/model_uint8.onnx on the onnxruntime-node CPU provider,
// through Transformers.js 3.8.1 (the same library version as the product), fed the input tensor built by src/ai/preprocess.mjs from the decoded RGBA,
// which is exactly what the browser worker builds. Local files only (the git-ignored models/ folder); nothing is downloaded.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { depthInput } from '../../src/ai/preprocess.mjs';
import { REPO_ROOT } from './frozen-sources.mjs';
export const DEPTH_REPO = 'onnx-community/depth-anything-v2-small';
export const DEPTH_FILE = 'onnx/model_uint8.onnx';
export const MODELS_DIR = path.join(REPO_ROOT, 'models');
export function depthFileSha256() {
  const p = path.join(MODELS_DIR, ...DEPTH_REPO.split('/'), ...DEPTH_FILE.split('/'));
  return fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : null;
}
let modelP = null, T = null;
async function model() {
  if (!modelP) {
    T = await import('@huggingface/transformers');
    T.env.allowRemoteModels = false;
    T.env.allowLocalModels = true;
    T.env.localModelPath = MODELS_DIR + path.sep;
    modelP = T.AutoModelForDepthEstimation.from_pretrained(DEPTH_REPO, { dtype: 'uint8', device: 'cpu' });
  }
  return modelP;
}
export async function depthFromTensor(inp) {
  const m = await model();
  const out = await m({ pixel_values: new T.Tensor('float32', inp.data, [1, 3, inp.height, inp.width]) });
  const d = out.predicted_depth;
  const dims = d.dims;
  return { width: dims[dims.length - 1], height: dims[dims.length - 2], data: Float32Array.from(d.data) };
}
export async function depthFromImage(img) { return depthFromTensor(depthInput(img.data, img.width, img.height)); }
export async function versions() {
  await model();
  const pj = (n) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'node_modules', ...n.split('/'), 'package.json'), 'utf8')).version;
  return { transformers: pj('@huggingface/transformers'), onnxruntimeNode: pj('onnxruntime-node') };
}
// Spearman rank correlation (average ranks for ties).
export function spearman(a, b) {
  const rank = (v) => {
    const n = v.length, idx = new Uint32Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    idx.sort((i, j) => v[i] - v[j]);
    const r = new Float64Array(n);
    for (let i = 0; i < n;) { let j = i; while (j + 1 < n && v[idx[j + 1]] === v[idx[i]]) j++; const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k]] = avg; i = j + 1; }
    return r;
  };
  const x = rank(a), y = rank(b), n = x.length;
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; }
  mx /= n; my /= n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return sxy / Math.sqrt(sxx * syy);
}
