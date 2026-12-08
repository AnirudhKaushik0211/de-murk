'use strict';
// M0 spike: download model files into spike/models/ (git-ignored) and log every download (URL, bytes, sha256) to logs/downloads.jsonl.
// Stops at once if data-limit-reached.flag exists in the owner's task folder; requires data-approved.flag for anything over 50 MB.
// Usage: node fetch-models.cjs <name> ...    (names are keys of PLAN below; "all" runs everything)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const FLAGDIR = process.env.UWE_FLAGDIR || path.join(__dirname, '..', '..', '.agents', 'tasks', 'underwater-enhancer'); // owner's planning folder next to the repository
const MODELS = path.join(__dirname, 'models');
const LOG = path.join(__dirname, 'logs', 'downloads.jsonl');
const HF = 'https://huggingface.co';

const PLAN = {
  minilm: { repo: 'Xenova/all-MiniLM-L6-v2', dest: 'Xenova/all-MiniLM-L6-v2', pick: /^(config\.json|tokenizer\.json|tokenizer_config\.json|special_tokens_map\.json|onnx\/model_quantized\.onnx|LICENSE.*)$/ },
  clipseg: { repo: 'Xenova/clipseg-rd64-refined', dest: 'Xenova/clipseg-rd64-refined', pick: /^(config\.json|preprocessor_config\.json|tokenizer\.json|tokenizer_config\.json|special_tokens_map\.json|vocab\.json|merges\.txt|onnx\/model_q4f16\.onnx|onnx\/model_uint8\.onnx|LICENSE.*|README\.md)$/ },
  depth: { repo: 'onnx-community/depth-anything-v2-small', dest: 'onnx-community/depth-anything-v2-small', pick: /^(config\.json|preprocessor_config\.json|onnx\/model_q4f16\.onnx|onnx\/model_uint8\.onnx|LICENSE.*|README\.md)$/ },
  qwen16: { repo: 'mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC', dest: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC/resolve/main', pick: /.*/ },
  qwen32: { repo: 'mlc-ai/Qwen2.5-0.5B-Instruct-q4f32_1-MLC', dest: 'Qwen2.5-0.5B-Instruct-q4f32_1-MLC/resolve/main', pick: /.*/ },
  lama: { repo: 'Carve/LaMa-ONNX', dest: 'Carve/LaMa-ONNX', pick: /^(lama_fp32\.onnx|README\.md|LICENSE.*)$/ },
};
const RAW = {
  'qwen16-lib': ['https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/Qwen2-0.5B-Instruct-q4f16_1_cs1k-webgpu.wasm', 'libs/Qwen2-0.5B-Instruct-q4f16_1_cs1k-webgpu.wasm'],
  'qwen32-lib': ['https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/Qwen2-0.5B-Instruct-q4f32_1_cs1k-webgpu.wasm', 'libs/Qwen2-0.5B-Instruct-q4f32_1_cs1k-webgpu.wasm'],
};

function logLine(o) { fs.mkdirSync(path.dirname(LOG), { recursive: true }); fs.appendFileSync(LOG, JSON.stringify(Object.assign({ t: new Date().toISOString() }, o)) + '\n'); }
function guard(expectedBytes) {
  if (fs.existsSync(path.join(FLAGDIR, 'data-limit-reached.flag'))) { console.error('STOP: data-limit-reached.flag exists. Not downloading.'); logLine({ event: 'stopped-by-flag' }); process.exit(3); }
  if (expectedBytes > 50e6 && !fs.existsSync(path.join(FLAGDIR, 'data-approved.flag'))) { console.error('STOP: data-approved.flag missing for a download over 50 MB.'); process.exit(4); }
}
async function getJson(url) {
  guard(0);
  const r = await fetch(url, { headers: { 'user-agent': 'uwe-spike-m0' } });
  const text = await r.text();
  logLine({ event: 'api', url, status: r.status, bytes: Buffer.byteLength(text) });
  if (!r.ok) throw new Error(url + ' -> ' + r.status);
  return JSON.parse(text);
}
async function download(url, destRel, expected) {
  const dest = path.join(MODELS, destRel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest) && expected && fs.statSync(dest).size === expected) {
    const h = crypto.createHash('sha256'); h.update(fs.readFileSync(dest));
    logLine({ event: 'skip-existing', url, dest: destRel, bytes: expected, sha256: h.digest('hex') });
    return;
  }
  guard(expected || 0);
  const t0 = Date.now();
  const r = await fetch(url, { headers: { 'user-agent': 'uwe-spike-m0' }, redirect: 'follow' });
  if (!r.ok) throw new Error(url + ' -> ' + r.status);
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  const out = fs.createWriteStream(dest);
  const reader = r.body.getReader();
  let lastCheck = Date.now();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    hash.update(value); bytes += value.length;
    if (!out.write(value)) await new Promise((res) => out.once('drain', res));
    if (Date.now() - lastCheck > 5000) { lastCheck = Date.now(); guard(0); }
  }
  await new Promise((res) => out.end(res));
  const sha = hash.digest('hex');
  const hdr = (n) => r.headers.get(n) || null;
  logLine({ event: 'download', url, finalUrl: r.url, dest: destRel, status: r.status, bytes, sha256: sha, ms: Date.now() - t0, repoCommit: hdr('x-repo-commit'), linkedEtag: hdr('x-linked-etag'), etag: hdr('etag'),
    linkedEtagMatchesSha: hdr('x-linked-etag') ? hdr('x-linked-etag').replace(/"/g, '') === sha : null });
  console.log(`${destRel} ${bytes} ${sha}`);
}
(async () => {
  let names = process.argv.slice(2);
  if (names.includes('all')) names = Object.keys(PLAN).concat(Object.keys(RAW));
  for (const n of names) {
    if (RAW[n]) { await download(RAW[n][0], RAW[n][1], 0); continue; }
    const p = PLAN[n]; if (!p) throw new Error('unknown ' + n);
    const info = await getJson(`${HF}/api/models/${p.repo}`);
    logLine({ event: 'repo-info', repo: p.repo, sha: info.sha, license: info.cardData && info.cardData.license, tags: info.tags && info.tags.slice(0, 12), lastModified: info.lastModified });
    const tree = await getJson(`${HF}/api/models/${p.repo}/tree/main?recursive=true`);
    for (const f of tree.filter((x) => x.type === 'file' && p.pick.test(x.path))) {
      await download(`${HF}/${p.repo}/resolve/main/${f.path}`, path.join(p.dest, f.path), f.size);
    }
  }
})().catch((e) => { console.error(e); process.exit(1); });
