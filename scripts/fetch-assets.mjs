// Vendoring script (design 14, supply chain). Copies pinned runtime files from the local node_modules (installed by `npm install` with exact versions)
// into vendor/, then writes vendor/MANIFEST.json with size and SHA-256 per file. It makes no network requests.
// Sources are listed in vendor/assets.json: { "sources": [ { "name": "...", "package": "<npm name>", "version": "<exact>", "from": "<path inside the package>", "to": "<path inside vendor/>" } ] }
// LITE vendors nothing (no runtime libraries). The list is empty until M8.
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

export function fetchAssets({ repo = REPO } = {}) {
  const vendor = path.join(repo, 'vendor');
  const cfgPath = path.join(vendor, 'assets.json');
  const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : { sources: [] };
  const sources = [];
  for (const s of cfg.sources) {
    const pkgDir = path.join(repo, 'node_modules', ...s.package.split('/'));
    const pj = path.join(pkgDir, 'package.json');
    if (!fs.existsSync(pj)) throw new Error(`${s.package} is not installed (run npm install first)`);
    const installed = JSON.parse(fs.readFileSync(pj, 'utf8')).version;
    if (installed !== s.version) throw new Error(`${s.package}: installed ${installed}, pinned ${s.version}`);
    const from = path.resolve(pkgDir, s.from);
    if (!from.startsWith(pkgDir + path.sep)) throw new Error(`${s.name}: source path leaves the package`);
    const to = path.resolve(vendor, s.to);
    if (!to.startsWith(vendor + path.sep)) throw new Error(`${s.name}: target path leaves vendor/`);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, { recursive: true });
    sources.push({ name: s.name, package: s.package, version: s.version });
  }
  const files = {};
  for (const rel of walk(vendor)) {
    if (rel === 'MANIFEST.json' || rel === 'assets.json') continue;
    const buf = fs.readFileSync(path.join(vendor, rel));
    files[rel] = { size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
  }
  fs.mkdirSync(vendor, { recursive: true });
  fs.writeFileSync(path.join(vendor, 'MANIFEST.json'), JSON.stringify({ sources, files }, null, 1) + '\n');
  return { sources, files };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = fetchAssets();
  console.log(`vendored ${Object.keys(r.files).length} files from ${r.sources.length} sources`);
}
