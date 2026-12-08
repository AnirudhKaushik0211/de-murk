// Publish scan (M10; docs/PUBLISH-CHECKLIST.md): the repository will be a public static site, so no tracked file may hold a secret, model weights, a benchmark
// image, a workspace path or an internal reference. It complements scripts/precommit-scan.mjs (which guards images under eval/).
//   node scripts/publish-scan.mjs        scans every tracked file; exit code 1 when something is found
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { imageSignature } from './precommit-scan.mjs';
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WEIGHT_EXT = new Set(['.onnx', '.bin', '.safetensors', '.pt', '.pth', '.ckpt', '.gguf', '.h5', '.tflite', '.zip', '.rar', '.7z', '.tar', '.gz']);
export const SECRET_PATTERNS = [
  ['AWS access key id', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Hugging Face token', /\bhf_[A-Za-z0-9]{30,}\b/],
  ['password or secret assignment', /\b(password|passwd|secret|api[_-]?key|token)\b\s*[:=]\s*['"][^'"\s]{8,}['"]/i],
];
export const INTERNAL_PATTERNS = [
  ['workspace user name or path', /anikaus|Vendor Specialist|[A-Za-z]:\\Users\\/],
  ['internal host or tool', /\.corp\.amazon|amazon\.dev|a2z\.com|aws\.dev|\bmidway\b|\bbrazil-|\bamzn\b|\bkiro\b/i],
];
// the scanner and its test hold the patterns (and sample bad strings) as text, so they cannot scan themselves
const SKIP = (p) => p === 'scripts/publish-scan.mjs' || p === 'test/m10.test.mjs' || p.startsWith('vendor/') || p === 'package-lock.json' || p === 'spike/package-lock.json' || p.startsWith('eval/records/');
const IMAGE_OK_DIRS = ['docs/', 'data/'];
const TEXT = /\.(mjs|cjs|js|json|jsonl|html|css|md|txt|yml|yaml)$|(^|\/)(LICENSE|\.gitignore)$/;
export function scanTracked(files, read) {
  const bad = [];
  for (const p of files) {
    if (SKIP(p)) continue;
    const ext = path.posix.extname(p).toLowerCase();
    if (WEIGHT_EXT.has(ext)) { bad.push(`${p}: ${ext} file (model weights or an archive)`); continue; }
    if (ext === '.wasm') { bad.push(`${p}: .wasm outside vendor/`); continue; }
    const buf = read(p);
    if (imageSignature(buf) && !IMAGE_OK_DIRS.some((d) => p.startsWith(d))) bad.push(`${p}: image outside docs/ and data/`);
    if (!TEXT.test(p)) continue;
    const text = buf.toString('utf8');
    for (const [name, re] of [...SECRET_PATTERNS, ...INTERNAL_PATTERNS]) if (re.test(text)) bad.push(`${p}: ${name}`);
  }
  return bad;
}
export function scanRepo(root = REPO) {
  const names = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean);
  return scanTracked(names, (p) => fs.readFileSync(path.join(root, p)));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bad = scanRepo();
  if (bad.length) { for (const b of bad) console.error('publish scan: ' + b); process.exit(1); }
  console.log('publish scan ok');
}
