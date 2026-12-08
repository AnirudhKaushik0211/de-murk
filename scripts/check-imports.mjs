// Import-graph check (design 6.2, 10 and 14; AC-24). Run as `node scripts/check-imports.mjs`; test/check-imports.test.mjs also runs it.
// Rules:
//  1. Dependency direction: core <- pipeline <- workers <- ui. lang uses core only. ai uses core and lang, never pipeline. generative uses core only,
//     and only generative/, ui/view-generative.mjs may import it. models uses core only.
//  2. core and pipeline are DOM-free and Node-API-free (no document, window, node: imports), so Node tests and the browser run the same code.
//  3. Every worker entry file imports workers/lockdown.mjs as its first statement.
//  4. Relative imports must resolve to an existing file. Bare specifiers are not allowed in src (nothing is bundled; vendored code is loaded by path).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ALLOWED = {
  core: ['core'],
  pipeline: ['core', 'pipeline'],
  lang: ['core', 'lang'],
  ai: ['core', 'lang', 'ai'],
  generative: ['core', 'generative'],
  models: ['core', 'models'],
  workers: ['core', 'pipeline', 'lang', 'ai', 'models', 'workers'],
  ui: ['core', 'pipeline', 'lang', 'ai', 'models', 'workers', 'generative', 'ui'], // generative: only ui/view-generative.mjs, see isolation rule
};
const DOM_FREE = new Set(['core', 'pipeline']);
const DOM_WORDS = /\b(document|window|HTMLElement|HTMLCanvasElement|OffscreenCanvas|ImageData|navigator|localStorage|sessionStorage|requestAnimationFrame)\b/;
const WORKER_ENTRY = /(^|-)worker(-|\.mjs$)/;

// Replace comments with spaces (keeping string contents) so import statements can be found with a regex.
export function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') { out += ' '; i++; } continue; }
    if (c === '/' && d === '*') {
      out += '  '; i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; }
      out += '  '; i += 2; continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; out += c; i++;
      while (i < n && src[i] !== q) { if (src[i] === '\\') { out += src[i++]; } out += src[i++]; }
      out += q; i++; continue;
    }
    out += c; i++;
  }
  return out;
}

export function parseImports(source) {
  const code = stripComments(source);
  const found = [];
  const re = /(?:^|[\s;{}])(?:import|export)\s*(?:[^'";]*?\sfrom\s*)?['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = re.exec(code))) found.push({ spec: m[1] || m[2], dynamic: !!m[2] });
  return found;
}

export function firstStatementImport(source) {
  const code = stripComments(source).trim();
  const m = /^import\s*['"]([^'"]+)['"]\s*;?/.exec(code);
  return m ? m[1] : null;
}

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p)); else if (e.name.endsWith('.mjs')) out.push(p);
  }
  return out;
}

export function checkImports(srcRoot) {
  const violations = [];
  const lockdownPath = path.join(srcRoot, 'workers', 'lockdown.mjs');
  const rel = (p) => path.relative(srcRoot, p).split(path.sep).join('/');
  for (const file of walk(srcRoot)) {
    const r = rel(file);
    const parts = r.split('/');
    const area = parts.length > 1 ? parts[0] : null; // null = top-level file of src/
    const source = fs.readFileSync(file, 'utf8');
    if (area && DOM_FREE.has(area)) {
      const code = stripComments(source).replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""');
      const w = DOM_WORDS.exec(code);
      if (w) violations.push({ file: r, rule: 'dom-free', message: `${area} must not use ${w[1]}` });
    }
    for (const imp of parseImports(source)) {
      if (imp.spec.startsWith('node:') || !imp.spec.startsWith('.')) {
        violations.push({ file: r, rule: 'bare-import', message: `non-relative import '${imp.spec}' is not allowed in src` });
        continue;
      }
      const target = path.resolve(path.dirname(file), imp.spec);
      if (!fs.existsSync(target)) { violations.push({ file: r, rule: 'unresolved', message: `cannot resolve '${imp.spec}'` }); continue; }
      const tr = rel(target);
      const tparts = tr.split('/');
      if (tparts[0] === '..') {
        // ai/ and generative/ may load the vendored runtime (vendor/, pinned and hashed in vendor/MANIFEST.json) by relative path; nothing else may leave src
        if ((area === 'ai' || area === 'generative') && tparts[1] === 'vendor') continue;
        violations.push({ file: r, rule: 'outside-src', message: `'${imp.spec}' leaves src` }); continue;
      }
      const tarea = tparts.length > 1 ? tparts[0] : null;
      if (area && tarea && area !== tarea && path.resolve(target) !== path.resolve(lockdownPath)) {
        const allowed = ALLOWED[area];
        if (allowed && !allowed.includes(tarea)) violations.push({ file: r, rule: 'direction', message: `${area}/ may not import ${tarea}/ ('${imp.spec}')` });
      }
      if (tarea === 'generative' && area !== 'generative' && r !== 'ui/view-generative.mjs') {
        violations.push({ file: r, rule: 'generative-isolation', message: `only generative/ and ui/view-generative.mjs may import generative/ ('${imp.spec}')` });
      }
    }
    if (WORKER_ENTRY.test(path.basename(file)) && path.resolve(file) !== path.resolve(lockdownPath)) {
      const first = firstStatementImport(source);
      const ok = first && first.startsWith('.') && path.resolve(path.dirname(file), first) === path.resolve(lockdownPath);
      if (!ok) violations.push({ file: r, rule: 'lockdown-first', message: 'worker entry file must start with import of workers/lockdown.mjs' });
    }
  }
  return violations;
}

const here = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === here) {
  const root = path.join(path.dirname(here), '..', 'src');
  const v = checkImports(root);
  if (v.length) { for (const x of v) console.error(`${x.rule}: ${x.file}: ${x.message}`); process.exit(1); }
  console.log('import graph ok');
}
