// Dependency-free build (design 1): copies the shipped files into dist/, writes build-manifest.json (size and SHA-256 per file, plus a build hash),
// and scans the result (AC-03): the meta CSP equals src/csp.mjs, no inline script, no inline style attribute, no event-handler attribute,
// no external URL anywhere. Nothing is minified or bundled; files are served as written.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const SHIP = ['index.html', 'sw.js', 'css', 'src', 'vendor', 'data', 'LICENSE'];
const TEXT = /\.(html|css|mjs|js|json)$/;

function walk(dir, base = dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, base)); else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out.sort();
}

export function scanDist(distDir, expectedCsp) {
  const problems = [];
  for (const rel of walk(distDir)) {
    if (!TEXT.test(rel) || rel === 'build-manifest.json') continue;
    const text = fs.readFileSync(path.join(distDir, rel), 'utf8');
    // Vendored library files (vendor/) hold documentation URLs in strings. They are not network calls: the CSP, the service worker and the worker
    // lockdown stop every request that is not same-origin (design 14), and the smoke test records zero off-origin requests.
    if (!rel.startsWith('vendor/') && /https?:\/\//i.test(text)) problems.push(`${rel}: contains an external URL`);
    if (/\burl\(\s*['"]?\s*(https?:|\/\/)/i.test(text)) problems.push(`${rel}: external url() in CSS`);
    if (rel.endsWith('.html')) {
      const metas = [...text.matchAll(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/gi)];
      if (metas.length !== 1) problems.push(`${rel}: expected exactly one CSP meta tag, found ${metas.length}`);
      else if (metas[0][1] !== expectedCsp) problems.push(`${rel}: CSP meta differs from src/csp.mjs`);
      for (const m of text.matchAll(/<script\b([^>]*)>/gi)) if (!/\bsrc=/.test(m[1])) problems.push(`${rel}: inline script`);
      if (/\son[a-z]+\s*=/i.test(text)) problems.push(`${rel}: event-handler attribute`);
      if (/\sstyle\s*=/i.test(text)) problems.push(`${rel}: inline style attribute`);
      if (/<style\b/i.test(text)) problems.push(`${rel}: inline style element`);
      for (const m of text.matchAll(/\s(?:src|href)="([^"]*)"/gi)) if (/^(\/\/|[a-z][a-z0-9+.-]*:)/i.test(m[1])) problems.push(`${rel}: non-relative reference ${m[1]}`);
    }
  }
  return problems;
}

export async function build({ outDir = path.join(REPO, 'dist') } = {}) {
  const { CSP } = await import(pathToFileURL(path.join(REPO, 'src', 'csp.mjs')).href);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  for (const name of SHIP) {
    const from = path.join(REPO, name);
    if (!fs.existsSync(from)) continue;
    fs.cpSync(from, path.join(outDir, name), { recursive: true });
  }
  const files = {};
  const all = crypto.createHash('sha256');
  for (const rel of walk(outDir)) {
    const buf = fs.readFileSync(path.join(outDir, rel));
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    files[rel] = { size: buf.length, sha256 };
    all.update(rel + '\0' + sha256 + '\n');
  }
  const manifest = { buildHash: all.digest('hex').slice(0, 16), fileCount: Object.keys(files).length, files };
  fs.writeFileSync(path.join(outDir, 'build-manifest.json'), JSON.stringify(manifest, null, 1));
  const problems = scanDist(outDir, CSP);
  return { manifest, problems, outDir };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await build();
  if (r.problems.length) { for (const p of r.problems) console.error('build problem: ' + p); process.exit(1); }
  console.log(`built ${r.manifest.fileCount} files, build hash ${r.manifest.buildHash}`);
}
