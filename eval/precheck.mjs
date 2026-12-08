// UIEB pre-checks (eval-plan 2.1, design M7). Reads only PNG headers (IHDR), never decodes pixels and never copies an image.
// Writes eval/data/dimensions.json (identifier, width, height per set: numbers only) and eval/data/precheck.json (counts and distributions).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// The dataset lives next to the repository (never inside it): <parent of the repository>/.datasets/uieb. UIEB_DIR overrides it.
export const DEFAULT_UIEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.datasets', 'uieb');
export const SETS = Object.freeze({
  raw: 'raw/raw-890',
  reference: 'reference/reference-890',
  challenging: 'challenging/challenging-60',
});
export const EXPECTED_COUNTS = Object.freeze({ raw: 890, reference: 890, challenging: 60 });
export function uiebDir() { return process.env.UIEB_DIR || DEFAULT_UIEB_DIR; }
// Some files carry a .png extension but contain JPEG data (found in the owner's copy), so the format is decided by the magic bytes, never by the extension.
export function sniffFormat(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  return 'unknown';
}
function jpegSize(buf) {
  let p = 2;
  while (p + 9 < buf.length) {
    if (buf[p] !== 0xff) { p++; continue; }
    const m = buf[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
    const len = buf.readUInt16BE(p + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: buf.readUInt16BE(p + 5), width: buf.readUInt16BE(p + 7), bitDepth: buf[p + 4], colourType: `jpeg-${buf[p + 9]}-components` };
    p += 2 + len;
  }
  throw new Error('no JPEG frame header');
}
export function readImageHeader(file) {
  const buf = fs.readFileSync(file);
  const format = sniffFormat(buf);
  if (format === 'png') {
    if (buf.toString('latin1', 12, 16) !== 'IHDR') throw new Error(`bad PNG: ${path.basename(file)}`);
    return { format, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bitDepth: buf[24], colourType: buf[25] };
  }
  if (format === 'jpeg') return { format, ...jpegSize(buf) };
  throw new Error(`unknown image format: ${path.basename(file)}`);
}
export function listSet(dir, set) {
  const d = path.join(dir, ...SETS[set].split('/'));
  return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort();
}
export const idOf = (name) => name.replace(/\.[^.]+$/, '');
export function distribution(values) {
  const v = values.slice().sort((a, b) => a - b);
  const n = v.length;
  const median = n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
  return { min: v[0], median, max: v[n - 1] };
}
export function precheck(dir = uiebDir()) {
  const out = { counts: {}, formats: {}, extensions: {}, width: {}, height: {}, pixels: {}, colourTypes: {}, bitDepths: {} };
  const rows = {};
  const names = {};
  for (const set of Object.keys(SETS)) {
    const files = listSet(dir, set);
    names[set] = files;
    out.counts[set] = files.length;
    const hs = files.map((f) => readImageHeader(path.join(dir, ...SETS[set].split('/'), f)));
    out.extensions[set] = [...new Set(files.map((f) => path.extname(f).toLowerCase()))];
    out.formats[set] = Object.fromEntries([...new Set(hs.map((h) => h.format))].map((t) => [t, hs.filter((h) => h.format === t).length]));
    rows[set] = files.map((f, i) => ({ id: idOf(f), width: hs[i].width, height: hs[i].height }));
    out.width[set] = distribution(hs.map((h) => h.width));
    out.height[set] = distribution(hs.map((h) => h.height));
    out.pixels[set] = distribution(hs.map((h) => h.width * h.height));
    out.colourTypes[set] = Object.fromEntries([...new Set(hs.map((h) => h.colourType))].map((t) => [t, hs.filter((h) => h.colourType === t).length]));
    out.bitDepths[set] = Object.fromEntries([...new Set(hs.map((h) => h.bitDepth))].map((t) => [t, hs.filter((h) => h.bitDepth === t).length]));
  }
  const rawSet = new Set(names.raw), refSet = new Set(names.reference);
  out.rawVsReferenceNameDifferences = names.raw.filter((n) => !refSet.has(n)).length + names.reference.filter((n) => !rawSet.has(n)).length;
  out.challengingOverlapWithRaw = names.challenging.filter((n) => rawSet.has(n)).length;
  // raw and reference of the same identifier should have equal dimensions
  const refById = new Map(rows.reference.map((r) => [r.id, r]));
  out.rawReferenceDimensionMismatches = rows.raw.filter((r) => { const q = refById.get(r.id); return !q || q.width !== r.width || q.height !== r.height; }).length;
  out.countsMatchExpected = Object.keys(EXPECTED_COUNTS).every((k) => out.counts[k] === EXPECTED_COUNTS[k]);
  return { summary: out, rows };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const { summary, rows } = precheck();
  console.log(JSON.stringify(summary, null, 1));
  if (!summary.countsMatchExpected) { console.error('COUNT MISMATCH: expected 890 / 890 / 60. Stop and report.'); process.exit(2); }
  fs.writeFileSync(path.join(here, 'data', 'precheck.json'), JSON.stringify(summary, null, 1) + '\n');
  fs.writeFileSync(path.join(here, 'data', 'dimensions.json'), JSON.stringify(rows) + '\n');
}


