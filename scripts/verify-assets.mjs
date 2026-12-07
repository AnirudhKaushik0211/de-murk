// Verifies vendor/ against vendor/MANIFEST.json: every listed file exists with the recorded size and SHA-256, and no unlisted file is present.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');

function walk(dir, base = dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, base)); else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out.sort();
}

export function verifyAssets({ repo = REPO } = {}) {
  const vendor = path.join(repo, 'vendor');
  const mp = path.join(vendor, 'MANIFEST.json');
  if (!fs.existsSync(mp)) return ['vendor/MANIFEST.json is missing'];
  const manifest = JSON.parse(fs.readFileSync(mp, 'utf8'));
  const problems = [];
  for (const [rel, meta] of Object.entries(manifest.files || {})) {
    const p = path.join(vendor, rel);
    if (!fs.existsSync(p)) { problems.push(`${rel}: missing`); continue; }
    const buf = fs.readFileSync(p);
    if (buf.length !== meta.size) problems.push(`${rel}: size ${buf.length}, expected ${meta.size}`);
    if (crypto.createHash('sha256').update(buf).digest('hex') !== meta.sha256) problems.push(`${rel}: SHA-256 mismatch`);
  }
  for (const rel of walk(vendor)) {
    if (rel === 'MANIFEST.json' || rel === 'assets.json') continue;
    if (!manifest.files || !manifest.files[rel]) problems.push(`${rel}: not listed in MANIFEST.json`);
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const p = verifyAssets();
  if (p.length) { for (const x of p) console.error('vendor problem: ' + x); process.exit(1); }
  console.log('vendor ok');
}
