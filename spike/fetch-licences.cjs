'use strict';
// M0 item 6: fetch licence texts for the libraries and models (small text files) into spike/licences/ and log URL, bytes, sha256 to logs/downloads.jsonl.
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const FLAGDIR = process.env.UWE_FLAGDIR || path.join(__dirname, '..', '..', '.agents', 'tasks', 'underwater-enhancer'); // owner's planning folder next to the repository
const OUT = path.join(__dirname, 'licences'); const LOG = path.join(__dirname, 'logs', 'downloads.jsonl');
const ORT = '89f8206ba4f1c22c39e0297fb55272e8ce8cd7d0';
const FILES = [
  ['ort-LICENSE.txt', 'https://raw.githubusercontent.com/microsoft/onnxruntime/v1.22.0/LICENSE'],
  ['ort-ThirdPartyNotices.txt', 'https://raw.githubusercontent.com/microsoft/onnxruntime/v1.22.0/ThirdPartyNotices.txt'],
  ['ort-LICENSE-main.txt', 'https://raw.githubusercontent.com/microsoft/onnxruntime/main/LICENSE'],
  ['transformersjs-LICENSE.txt', 'https://raw.githubusercontent.com/huggingface/transformers.js/3.8.1/LICENSE'],
  ['webllm-LICENSE.txt', 'https://raw.githubusercontent.com/mlc-ai/web-llm/v0.2.89/LICENSE'],
  ['lama-LICENSE.txt', 'https://raw.githubusercontent.com/advimman/lama/main/LICENSE'],
  ['phrasecut-README.md', 'https://raw.githubusercontent.com/ChenyunWu/PhraseCutDataset/master/README.md'],
  ['clipseg-repo-LICENSE.txt', 'https://raw.githubusercontent.com/timojl/clipseg/master/LICENSE'],
  ['depthanythingv2-README.md', 'https://raw.githubusercontent.com/DepthAnything/Depth-Anything-V2/main/README.md'],
  ['hf-clipseg-card.md', 'https://huggingface.co/CIDAS/clipseg-rd64-refined/raw/main/README.md'],
  ['hf-depth-small-card.md', 'https://huggingface.co/depth-anything/Depth-Anything-V2-Small/raw/main/README.md'],
  ['hf-minilm-card.md', 'https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/raw/main/README.md'],
  ['hf-xenova-minilm-card.md', 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/raw/main/README.md'],
  ['hf-xenova-clipseg-card.md', 'https://huggingface.co/Xenova/clipseg-rd64-refined/raw/main/README.md'],
  ['hf-qwen05-card.md', 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct/raw/main/README.md'],
  ['hf-qwen05-LICENSE.txt', 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct/raw/main/LICENSE'],
  ['hf-mlc-qwen05-q4f16-card.md', 'https://huggingface.co/mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC/raw/main/README.md'],
  ['hf-bigLama-card.md', 'https://huggingface.co/smartywu/big-lama/raw/main/README.md'],
  ['euvp-page.html', 'http://irvlab.cs.umn.edu/resources/euvp-dataset'],
  ['euvp-github-irvlab.md', 'https://raw.githubusercontent.com/IRVLab/EUVP/master/README.md'],
];
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, url] of FILES) {
    if (fs.existsSync(path.join(FLAGDIR, 'data-limit-reached.flag'))) { console.error('STOP flag'); process.exit(3); }
    if (fs.existsSync(path.join(OUT, name))) continue;
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'uwe-spike-m0' }, redirect: 'follow' }); const buf = Buffer.from(await r.arrayBuffer());
      const sha = crypto.createHash('sha256').update(buf).digest('hex');
      if (r.ok) fs.writeFileSync(path.join(OUT, name), buf);
      fs.appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), event: 'download', url, dest: 'licences/' + name, status: r.status, bytes: buf.length, sha256: sha }) + '\n');
      console.log(r.status, name, buf.length, sha.slice(0, 12));
    } catch (e) { console.log('ERR', name, e.message); }
  }
})();


