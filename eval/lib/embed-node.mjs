// MiniLM embeddings in Node for the matcher's dev runs (eval-plan 9.3): Xenova/all-MiniLM-L6-v2 onnx/model_quantized.onnx through Transformers.js 3.8.1 on
// onnxruntime-node CPU, local files only. The spike measured browser-WASM versus Node embeddings at a minimum cosine of 0.9999997 (docs/SPIKE-REPORT.md),
// and the browser smoke check compares the matcher's decisions on the dev requests between the two runtimes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { REPO_ROOT } from './frozen-sources.mjs';
import { exemplarList, buildIndex, embedEach } from '../../src/lang/matcher.mjs';
export const MATCHER_REPO = 'Xenova/all-MiniLM-L6-v2';
export const MATCHER_FILE = 'onnx/model_quantized.onnx';
const MODELS_DIR = path.join(REPO_ROOT, 'models');
export function matcherFileSha256() {
  const p = path.join(MODELS_DIR, ...MATCHER_REPO.split('/'), ...MATCHER_FILE.split('/'));
  return fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : null;
}
let ex = null;
export async function embedNode(texts) {
  if (!ex) {
    const T = await import('@huggingface/transformers');
    T.env.allowRemoteModels = false;
    T.env.allowLocalModels = true;
    T.env.localModelPath = MODELS_DIR + path.sep;
    ex = await T.pipeline('feature-extraction', MATCHER_REPO, { dtype: 'q8', device: 'cpu' });
  }
  const out = await ex(texts, { pooling: 'mean', normalize: true });
  const dim = out.dims[1];
  return Array.from({ length: out.dims[0] }, (_, i) => Float32Array.from(out.data.subarray(i * dim, (i + 1) * dim)));
}
export async function nodeIndex(exemplars) {
  const list = exemplarList(exemplars);
  const vecs = await embedEach(embedNode, list.map((x) => x.text));
  const dim = vecs[0].length;
  const flat = new Float32Array(list.length * dim);
  vecs.forEach((v, i) => flat.set(v, i * dim));
  return buildIndex(exemplars, flat, dim);
}
