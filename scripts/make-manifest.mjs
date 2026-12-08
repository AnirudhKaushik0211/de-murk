// Writes src/models/manifest.json (design 12.2): the single list of downloadable files with size and SHA-256, read by the model manager.
// The sizes and hashes are computed from the local models folder (default <repo>/models, git-ignored), which holds exactly the files that M0 downloaded
// (spike/logs/downloads.jsonl) and nothing else. The manifest is committed and shipped with the app, so the consent dialog can show exact sizes before any request.
//   node scripts/make-manifest.mjs [--models <dir>]
// The partCachePrefix field is informational; the manager keeps verified chunks in Cache Storage uwe-part-v1. Unit: MB = 10^6 bytes everywhere (design 4.1). URLs are written without a scheme because the build scan rejects external URLs in shipped files.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { MODELS_BASE } from '../src/hosting.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
// Revisions are the Hugging Face commit hashes that M0 read (spike/logs/downloads.jsonl, repo-info events).
// GitHub rejects files above 100 MB, so a file above PART_BYTES is hosted as parts (<file>.part00, .part01, ...) listed in the manifest as file.parts; the manager fetches them whole and joins them
// (scripts/split-models.mjs writes the part files). Regions (138.1 MB) and object removal (208.0 MB) are split; the manager checks every part and then the whole file.
export const PART_BYTES = 64000000;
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
    id: 'depth', evaluated: true, level: 'standard', order: 2, name: 'Depth for the water estimate', repo: 'onnx-community/depth-anything-v2-small', revision: '4472b7362082ad9968fee890ca0f1e5aca36b93d',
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
  // WIDE (M9). The language model is WebLLM's prebuilt Qwen2.5-0.5B-Instruct (design 11.3). WebLLM asks for exactly these 12 files (M0 net audit): the config, the
  // tokenizer, the tensor cache index, 8 weight shards and the model library (.wasm). The folder layout <repo>/resolve/main/<file> is the one WebLLM builds URLs with.
  // An entry in `files` that is an object { rel } is a path relative to the models folder, written to the manifest as is (the library sits in models/libs/).
  {
    id: 'llm-f16', evaluated: true, level: 'wide', order: 4, name: 'Language model (this device supports 16-bit shaders)', repo: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', sourceRepo: 'mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC', revision: '32ff081fe7e4dfe4ffb167b94c66fdf11e02b8ad',
    variant: 'Qwen2.5-0.5B-Instruct q4f16_1 (WebLLM prebuilt, WebGPU)', backend: 'webgpu', licence: 'Apache-2.0 (base model Qwen/Qwen2.5-0.5B-Instruct; the MLC repository card states none)', source: 'huggingface.co/mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    enables: 'Reads longer or looser requests and turns them into the same fixed list of edits. It asks when it is unsure and refuses what the filters cannot do. It never edits pixels.',
    time: 'a few seconds per request after about 4 to 9 s of loading', memory: 'MEMORY_LLM',
    webllm: { modelId: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', lib: 'libs/Qwen2-0.5B-Instruct-q4f16_1_cs1k-webgpu.wasm', vramMB: 944.62, build: 'f16' },
    needs: ['runtime-llm'],
    files: ['resolve/main/mlc-chat-config.json', 'resolve/main/tokenizer.json', 'resolve/main/tensor-cache.json', ...Array.from({ length: 8 }, (_, i) => `resolve/main/params_shard_${i}.bin`), { rel: 'libs/Qwen2-0.5B-Instruct-q4f16_1_cs1k-webgpu.wasm' }],
  },
  {
    id: 'llm-f32', evaluated: true, level: 'wide', order: 4, name: 'Language model (this device has no 16-bit shaders)', repo: 'Qwen2.5-0.5B-Instruct-q4f32_1-MLC', sourceRepo: 'mlc-ai/Qwen2.5-0.5B-Instruct-q4f32_1-MLC', revision: '8e6ec5f417c7d0e1414703ef619b8a24686e3ab0',
    variant: 'Qwen2.5-0.5B-Instruct q4f32_1 (WebLLM prebuilt, WebGPU)', backend: 'webgpu', licence: 'Apache-2.0 (base model Qwen/Qwen2.5-0.5B-Instruct; the MLC repository card states none)', source: 'huggingface.co/mlc-ai/Qwen2.5-0.5B-Instruct-q4f32_1-MLC',
    enables: 'Reads longer or looser requests and turns them into the same fixed list of edits. It asks when it is unsure and refuses what the filters cannot do. It never edits pixels.',
    time: 'a few seconds per request after about 4 to 9 s of loading', memory: 'MEMORY_LLM',
    webllm: { modelId: 'Qwen2.5-0.5B-Instruct-q4f32_1-MLC', lib: 'libs/Qwen2-0.5B-Instruct-q4f32_1_cs1k-webgpu.wasm', vramMB: 1060.2, build: 'f32' },
    needs: ['runtime-llm'],
    files: ['resolve/main/mlc-chat-config.json', 'resolve/main/tokenizer.json', 'resolve/main/tensor-cache.json', ...Array.from({ length: 8 }, (_, i) => `resolve/main/params_shard_${i}.bin`), { rel: 'libs/Qwen2-0.5B-Instruct-q4f32_1_cs1k-webgpu.wasm' }],
  },
  {
    id: 'lama', level: 'wide', order: 5, name: 'Object removal (generative mode)', repo: 'Carve/LaMa-ONNX', revision: 'c3c0c9e468934d62e79c329e35d82dd09ff8c444',
    variant: 'lama_fp32.onnx (LaMa, ONNX Runtime Web on the processor)', backend: 'wasm', licence: 'Apache-2.0 (LaMa code and weights; the model was trained on Places2, whose terms allow non-commercial research and education only)', source: 'huggingface.co/Carve/LaMa-ONNX',
    enables: 'Removes an object you have masked and fills the gap with new pixels. This is generative: the new pixels are made up, marked on the preview and in the report, and the export name says so. Your original stays one click away.',
    time: 'slow: about 30 s per fill on a mid-range laptop processor', memory: 'MEMORY_LAMA',
    needs: ['runtime', 'runtime-ort'],
    files: ['lama_fp32.onnx'],
  },
];
// The on-device runtime (Transformers.js 3.8.1 with ONNX Runtime Web, vendored under vendor/transformers/) is downloaded once with the first model, stored
// in the same cache, and counted in the size the dialog shows. Paths are relative to the app (base 'app'), not to the models folder.
export const RUNTIME_FILES = ['vendor/transformers/transformers.min.js', 'vendor/transformers/ort-wasm-simd-threaded.jsep.mjs', 'vendor/transformers/ort-wasm-simd-threaded.jsep.wasm'];
// Wide runtimes (M9): WebLLM (the page imports it when the language model is first used) and the ONNX Runtime Web loader with the WebGPU and WebAssembly backends (object removal).
export const RUNTIME_LLM_FILES = ['vendor/web-llm/index.js'];
export const RUNTIME_ORT_FILES = ['vendor/ort/ort.webgpu.min.mjs'];
// Memory lines of the Wide rows, from the M9 measurements (docs/DECISIONS.md M9-01).
export const MEMORY_TEXT = { MEMORY_LLM: 'about 0.7 GB for the browser tab plus graphics memory of typically about 940 to 1,000 MB (worst seen about 1,410 MB) while it runs (M9 measurements)', MEMORY_LAMA: 'large: about 1.1 GB of memory while it runs (M9 measurements: 1,077 to 1,093 MB for the browser tab process)' };
// WebLLM 0.2.89 keeps the chat config, the model library and the weights in three Cache Storage names (spike report M0 item 2). The manager writes each file there.
const webllmCache = (rel) => (/mlc-chat-config\.json$/.test(rel) ? 'webllm/config' : /\.wasm$/.test(rel) ? 'webllm/wasm' : 'webllm/model');
const hashFile = (buf) => {
  const chunks = [];
  for (let o = 0; o < buf.length; o += CHUNK_BYTES) chunks.push(crypto.createHash('sha256').update(buf.subarray(o, Math.min(buf.length, o + CHUNK_BYTES))).digest('hex'));
  return { size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), chunks };
};
export function buildManifest(modelsDir, { evaluated = false } = {}) {
  const runtime = { id: 'runtime', level: 'standard', order: 0, name: 'On-device runtime (needed once by any of the Standard downloads)', base: 'app', licence: 'Apache-2.0 (Transformers.js) and MIT (ONNX Runtime Web)', source: 'npm @huggingface/transformers 3.8.1', revision: '3.8.1', enables: 'Runs the downloaded files in this browser tab, on the processor (WebAssembly, one thread).', time: '', memory: '', files: RUNTIME_FILES.map((p) => ({ path: p, ...hashFile(fs.readFileSync(path.join(REPO, ...p.split('/')))) })) };
  const runtimeLlm = { id: 'runtime-llm', level: 'wide', order: 0, name: 'On-device language-model runtime (WebLLM, needed by the language model)', base: 'app', licence: 'Apache-2.0 (WebLLM)', source: 'npm @mlc-ai/web-llm 0.2.89', revision: '0.2.89', enables: 'Runs the language model on the graphics processor (WebGPU) in this browser tab.', time: '', memory: '', files: RUNTIME_LLM_FILES.map((p) => ({ path: p, ...hashFile(fs.readFileSync(path.join(REPO, ...p.split('/')))) })) };
  const runtimeOrt = { id: 'runtime-ort', level: 'wide', order: 0, name: 'On-device runtime for object removal (ONNX Runtime Web loader with WebGPU and WebAssembly)', base: 'app', licence: 'MIT (ONNX Runtime Web)', source: 'npm onnxruntime-web 1.22.0-dev.20250409-89f8206ba4', revision: '1.22.0-dev.20250409-89f8206ba4', enables: 'Runs the object-removal model in this browser tab, on the processor (WebAssembly, one thread).', time: '', memory: '', files: RUNTIME_ORT_FILES.map((p) => ({ path: p, ...hashFile(fs.readFileSync(path.join(REPO, ...p.split('/')))) })) };
  const models = MODELS.filter((m) => !!m.evaluated === evaluated).map((m) => ({
    id: m.id, level: m.level, order: m.order, needs: m.needs || ['runtime'], name: m.name, repo: m.repo, revision: m.revision, variant: m.variant, backend: m.backend, licence: m.licence, source: m.source,
    enables: m.enables, time: m.time, memory: m.memory.startsWith('MEMORY_') ? MEMORY_TEXT[m.memory] : m.memory,
    ...(m.sourceRepo ? { sourceRepo: m.sourceRepo } : {}),
    ...(m.webllm ? { webllm: { ...m.webllm, dir: m.repo } } : {}),
    files: m.files.map((f) => {
      const rel = typeof f === 'object' ? f.rel : `${m.repo}/${f}`;
      const buf = fs.readFileSync(path.join(modelsDir, ...rel.split('/')));
      const chunks = [];
      for (let o = 0; o < buf.length; o += CHUNK_BYTES) chunks.push(crypto.createHash('sha256').update(buf.subarray(o, Math.min(buf.length, o + CHUNK_BYTES))).digest('hex'));
      const parts = [];
      if (!evaluated && buf.length > PART_BYTES) for (let o = 0, i = 0; o < buf.length; o += PART_BYTES, i++) { const b = buf.subarray(o, Math.min(buf.length, o + PART_BYTES)); parts.push({ path: `${rel}.part${String(i).padStart(2, '0')}`, size: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') }); }
      return { path: rel, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), chunks, ...(parts.length ? { parts } : {}), ...(m.webllm ? { cache: webllmCache(rel) } : {}) };
    }),
  }));
  return {
    v: 1,
    unit: 'MB means 10^6 bytes',
    modelsBase: MODELS_BASE,
    cacheName: 'uwe-models-v1',
    partCachePrefix: 'uwe-part-',
    chunkBytes: CHUNK_BYTES,
    maxPartBytes: PART_BYTES,
    cacheNames: ['webllm/config', 'webllm/wasm', 'webllm/model'],
    note: 'cacheNames are the Cache Storage names that WebLLM 0.2.89 creates (spike report M0 item 2). The manager writes the language-model files straight into them (file.cache), and removal deletes only the entries under our models path.',
    models: evaluated ? [runtime, runtimeLlm, ...models] : [runtime, runtimeOrt, ...models],
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--models');
  const dir = i >= 0 ? path.resolve(process.argv[i + 1]) : path.join(REPO, 'models');
  const m = buildManifest(dir);
  fs.mkdirSync(path.join(REPO, 'src', 'models'), { recursive: true });
  fs.writeFileSync(path.join(REPO, 'src', 'models', 'manifest.json'), JSON.stringify(m, null, 1) + '\n');
  // M10 (owner decision 2026-12-08): the depth model and the language model were evaluated and removed from the product. Their entries (sizes, hashes) stay
  // here as evidence for the held-out records (frozen keys hash the language-model files through this file). Nothing under eval/ is served or hosted.
  const ev = buildManifest(dir, { evaluated: true });
  ev.note = 'Evaluated and removed from the product (docs/DECISIONS.md M10-01, M10-02). Not offered to users, not shipped, weights not hosted. Kept so that the frozen request keys and the held-out records stay checkable.';
  fs.writeFileSync(path.join(REPO, 'eval', 'evaluated-models.json'), JSON.stringify(ev, null, 1) + '\n');
  for (const x of [...m.models, ...ev.models]) console.log(`${x.id}: ${x.files.length} files, ${x.files.reduce((s, f) => s + f.size, 0)} bytes`);
}
