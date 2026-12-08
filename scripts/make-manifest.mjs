// Writes src/models/manifest.json (design 12.2): the single list of downloadable files with size and SHA-256, read by the model manager.
// The sizes and hashes are computed from the local models folder (default <repo>/models, git-ignored), which holds exactly the files that M0 downloaded
// (spike/logs/downloads.jsonl) and nothing else. The manifest is committed and shipped with the app, so the consent dialog can show exact sizes before any request.
//   node scripts/make-manifest.mjs [--models <dir>]
// The partCachePrefix field is informational; the manager keeps verified chunks in Cache Storage uwe-part-v1. Unit: MB = 10^6 bytes everywhere (design 4.1). URLs are written without a scheme because the build scan rejects external URLs in shipped files.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
// Revisions are the Hugging Face commit hashes that M0 read (spike/logs/downloads.jsonl, repo-info events).
export const CHUNK_BYTES = 8000000; // resume granularity with Range support (design 12.2); every chunk has its own SHA-256 so a bad chunk is found and re-fetched alone
export const MODELS = [
  {
    id: 'matcher', level: 'standard', order: 1, name: 'Request matcher', repo: 'Xenova/all-MiniLM-L6-v2', revision: '751bff37182d3f1213fa05d7196b954e230abad9',
    variant: 'onnx/model_quantized.onnx (8-bit)', backend: 'wasm', licence: 'Apache-2.0', source: 'huggingface.co/Xenova/all-MiniLM-L6-v2',
    enables: 'Understands loose wording such as "it looks too sickly green" and maps it to the fixed list of edits. It asks you when it is not sure. It never edits pixels.',
    time: 'well under 1 s per request after about 4 s of preparation the first time', memory: 'about 0.6 GB of memory while it runs (M8 measurements: 500 to 576 MB for the browser tab process)',
    files: ['config.json', 'special_tokens_map.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx'],
  },
  {
    id: 'depth', level: 'standard', order: 2, name: 'Depth for the water estimate', repo: 'onnx-community/depth-anything-v2-small', revision: '4472b7362082ad9968fee890ca0f1e5aca36b93d',
    variant: 'onnx/model_uint8.onnx', backend: 'wasm', licence: 'Apache-2.0', source: 'huggingface.co/onnx-community/depth-anything-v2-small',
    enables: 'Estimates how far each part of the photo is from the camera, to refine the per-photo water-colour estimate. It is a toggle and the change report says whether it was used.',
    time: 'about 3 to 4 s per photo on a mid-range laptop processor', memory: 'about 0.7 GB of memory while it runs (M8 measurements: 646 to 704 MB for the browser tab process)',
    files: ['config.json', 'preprocessor_config.json', 'onnx/model_uint8.onnx'],
  },
  {
    id: 'regions', level: 'standard', order: 3, name: 'Regions by name', repo: 'Xenova/clipseg-rd64-refined', revision: '924dc94f85f58739f353f94258b33bc47eae4862',
    variant: 'onnx/model_uint8.onnx', backend: 'wasm', licence: 'Apache-2.0 (base model CIDAS/clipseg-rd64-refined; the Xenova card states none)', source: 'huggingface.co/Xenova/clipseg-rd64-refined',
    enables: 'Proposes a rough mask for a named subject such as "the diver" or "coral". You see it as an overlay, edit it, and only then apply a region edit to it.',
    time: 'slow: about 5 to 7 s per named subject on a mid-range laptop processor', memory: 'large: about 1.2 to 1.4 GB of memory while it runs (M8 measurements: 1,153 to 1,422 MB for the browser tab process)',
    files: ['config.json', 'merges.txt', 'preprocessor_config.json', 'special_tokens_map.json', 'tokenizer.json', 'tokenizer_config.json', 'vocab.json', 'onnx/model_uint8.onnx'],
  },
];
// The on-device runtime (Transformers.js 3.8.1 with ONNX Runtime Web, vendored under vendor/transformers/) is downloaded once with the first model, stored
// in the same cache, and counted in the size the dialog shows. Paths are relative to the app (base 'app'), not to the models folder.
export const RUNTIME_FILES = ['vendor/transformers/transformers.min.js', 'vendor/transformers/ort-wasm-simd-threaded.jsep.mjs', 'vendor/transformers/ort-wasm-simd-threaded.jsep.wasm'];
const hashFile = (buf) => {
  const chunks = [];
  for (let o = 0; o < buf.length; o += CHUNK_BYTES) chunks.push(crypto.createHash('sha256').update(buf.subarray(o, Math.min(buf.length, o + CHUNK_BYTES))).digest('hex'));
  return { size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), chunks };
};
export function buildManifest(modelsDir) {
  const runtime = { id: 'runtime', level: 'standard', order: 0, name: 'On-device runtime (needed once by any of the Standard downloads)', base: 'app', licence: 'Apache-2.0 (Transformers.js) and MIT (ONNX Runtime Web)', source: 'npm @huggingface/transformers 3.8.1', revision: '3.8.1', enables: 'Runs the downloaded files in this browser tab, on the processor (WebAssembly, one thread).', time: '', memory: '', files: RUNTIME_FILES.map((p) => ({ path: p, ...hashFile(fs.readFileSync(path.join(REPO, ...p.split('/')))) })) };
  const models = MODELS.map((m) => ({
    id: m.id, level: m.level, order: m.order, needs: ['runtime'], name: m.name, repo: m.repo, revision: m.revision, variant: m.variant, backend: m.backend, licence: m.licence, source: m.source,
    enables: m.enables, time: m.time, memory: m.memory,
    files: m.files.map((f) => {
      const buf = fs.readFileSync(path.join(modelsDir, ...m.repo.split('/'), ...f.split('/')));
      const chunks = [];
      for (let o = 0; o < buf.length; o += CHUNK_BYTES) chunks.push(crypto.createHash('sha256').update(buf.subarray(o, Math.min(buf.length, o + CHUNK_BYTES))).digest('hex'));
      return { path: `${m.repo}/${f}`, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), chunks };
    }),
  }));
  return {
    v: 1,
    unit: 'MB means 10^6 bytes',
    modelsBase: 'models/',
    cacheName: 'uwe-models-v1',
    partCachePrefix: 'uwe-part-',
    chunkBytes: CHUNK_BYTES,
    maxPartBytes: 64000000,
    cacheNames: ['webllm/config', 'webllm/wasm', 'webllm/model'],
    note: 'cacheNames are the Cache Storage names that WebLLM 0.2.89 creates (spike report M0 item 2). They are listed for the removal rule only; no WebLLM model is part of this build.',
    models: [runtime, ...models],
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--models');
  const dir = i >= 0 ? path.resolve(process.argv[i + 1]) : path.join(REPO, 'models');
  const m = buildManifest(dir);
  fs.mkdirSync(path.join(REPO, 'src', 'models'), { recursive: true });
  fs.writeFileSync(path.join(REPO, 'src', 'models', 'manifest.json'), JSON.stringify(m, null, 1) + '\n');
  for (const x of m.models) console.log(`${x.id}: ${x.files.length} files, ${x.files.reduce((s, f) => s + f.size, 0)} bytes`);
}
