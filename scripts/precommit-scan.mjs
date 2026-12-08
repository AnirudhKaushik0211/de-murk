// Pre-commit scan (eval-plan 2.1): rejects image files under eval/. UIEB images must never enter the repository (terms: no re-distribution).
// A file is rejected when its path has an image extension OR its first bytes are an image signature, so a renamed image is caught too.
// Usage: node scripts/precommit-scan.mjs            (scans the staged files; exit code 1 when something is rejected)
//        node scripts/precommit-scan.mjs --all      (scans every tracked file under eval/)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
export const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.jpe', '.jfif', '.gif', '.webp', '.bmp', '.tif', '.tiff', '.avif', '.heic', '.heif', '.ico', '.svg', '.psd', '.raw', '.dng', '.arw', '.cr2', '.nef']);
export const GUARDED_PREFIX = 'eval/';
export function imageSignature(buf) {
  if (!buf || buf.length < 4) return null;
  const hex = (n) => buf.subarray(0, n).toString('hex');
  if (hex(8) === '89504e470d0a1a0a') return 'png';
  if (hex(3) === 'ffd8ff') return 'jpeg';
  if (buf.toString('latin1', 0, 4) === 'GIF8') return 'gif';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (buf.toString('latin1', 0, 2) === 'BM' && buf.length > 14 && buf.readUInt32LE(10) < buf.length) return 'bmp';
  if (hex(4) === '49492a00' || hex(4) === '4d4d002a') return 'tiff';
  if (buf.length >= 12 && buf.toString('latin1', 4, 8) === 'ftyp' && /^(avif|avis|heic|heix|mif1|msf1)/.test(buf.toString('latin1', 8, 12))) return 'avif/heic';
  if (hex(4) === '00000100') return 'ico';
  if (buf.toString('latin1', 0, 4) === '8BPS') return 'psd';
  return null;
}
// files: [{ path: 'eval/x.json', head: Buffer }] with forward slashes. Returns the list of rejection messages.
export function scanFiles(files) {
  const bad = [];
  for (const f of files) {
    const p = f.path.replace(/\\/g, '/');
    if (!(p === 'eval' || p.startsWith(GUARDED_PREFIX))) continue;
    const ext = path.posix.extname(p).toLowerCase();
    if (IMAGE_EXT.has(ext)) { bad.push(`${p}: image file extension ${ext} is not allowed under eval/`); continue; }
    const sig = imageSignature(f.head);
    if (sig) bad.push(`${p}: content is a ${sig} image (renamed file?); images are not allowed under eval/`);
  }
  return bad;
}
// Walks a working-tree folder (for example <repo>/eval) and applies the same rule; used by the evaluation runners as a second line of defence.
export function scanTree(repoRoot, rel = 'eval') {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else { const fd = fs.openSync(full, 'r'); const head = Buffer.alloc(64); const n = fs.readSync(fd, head, 0, 64, 0); fs.closeSync(fd); files.push({ path: path.relative(repoRoot, full).replace(/\\/g, '/'), head: head.subarray(0, n) }); }
    }
  };
  const start = path.join(repoRoot, rel);
  if (fs.existsSync(start)) walk(start);
  return scanFiles(files);
}
function git(args, cwd, opts = {}) { return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28, ...opts }); }
export function stagedFiles(cwd) {
  const names = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], cwd, { encoding: 'utf8' }).split('\0').filter(Boolean);
  return names.map((n) => ({ path: n, head: git(['show', `:${n}`], cwd).subarray(0, 64) }));
}
export function trackedFiles(cwd) {
  const names = git(['ls-files', '-z', '--', 'eval'], cwd, { encoding: 'utf8' }).split('\0').filter(Boolean);
  return names.map((n) => ({ path: n, head: git(['show', `:${n}`], cwd).subarray(0, 64) }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cwd = process.cwd();
  const files = process.argv.includes('--all') ? trackedFiles(cwd) : stagedFiles(cwd);
  const bad = scanFiles(files);
  if (bad.length) {
    console.error('pre-commit scan: REJECTED\n' + bad.map((b) => '  ' + b).join('\n'));
    console.error('UIEB terms forbid re-distribution; only identifiers, per-image numbers and aggregates may be committed.');
    process.exit(1);
  }
  console.log(`pre-commit scan: ok (${files.length} file${files.length === 1 ? '' : 's'} checked)`);
}
