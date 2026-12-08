// Evaluation records (eval-plan 9.5): JSON Lines files written with an exclusive-create flag, never edited. Line 1 is the header, then one line per
// image or request, then a footer with the summary. The header carries the SHA-256 of the previous record file, which chains the records.
// Names: NNNN-<dev|heldout>-<decision>-<images|parse>.jsonl (NNNN counts up from 0001). Corrections are new files named ERRATA-<n>.md.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
export const NAME_RE = /^(\d{4})-(dev|heldout)-([A-Za-z0-9._-]+)-(images|parse)\.jsonl$/;
export const sha256File = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export function listRecords(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).map((name) => ({ name, m: NAME_RE.exec(name) })).filter((x) => x.m)
    .map(({ name, m }) => ({ name, file: path.join(dir, name), seq: Number(m[1]), split: m[2], decision: m[3], kind: m[4] }))
    .sort((a, b) => a.seq - b.seq);
}
export function readLines(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
}
export function readHeader(file) {
  const first = fs.readFileSync(file, 'utf8').split('\n', 1)[0];
  const h = JSON.parse(first);
  if (h.type !== 'header') throw new Error(`${path.basename(file)}: first line is not a header`);
  return h;
}
// Any file in the directory that looks like a held-out record, by name only, so a record with a damaged header still counts.
export function heldoutRecords(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((n) => /-heldout-/.test(n)).map((name) => {
    const m = NAME_RE.exec(name);
    return { name, file: path.join(dir, name), decision: m ? m[3] : null };
  });
}
export function createRecord(dir, { split, decision, kind, header }) {
  fs.mkdirSync(dir, { recursive: true });
  const existing = listRecords(dir);
  const prev = existing.length ? existing[existing.length - 1] : null;
  const seq = (prev ? prev.seq : 0) + 1;
  const name = `${String(seq).padStart(4, '0')}-${split}-${decision}-${kind}.jsonl`;
  const file = path.join(dir, name);
  const fd = fs.openSync(file, 'wx'); // fails if the file exists: no overwrite, no second record of the same name
  const full = { type: 'header', record: name, split, decision, kind, prevRecord: prev ? prev.name : null, prevSha256: prev ? sha256File(prev.file) : null, ...header };
  fs.writeSync(fd, JSON.stringify(full) + '\n');
  return {
    file, name,
    append(row) { fs.writeSync(fd, JSON.stringify({ type: 'row', ...row }) + '\n'); },
    finish(footer) { fs.writeSync(fd, JSON.stringify({ type: 'footer', ...footer }) + '\n'); fs.closeSync(fd); },
    abort() { try { fs.closeSync(fd); } catch { /* already closed */ } },
  };
}
// Chain check used by scripts/verify-records.mjs. Returns a list of problems (empty when the chain is intact).
export function verifyChain(dir) {
  const problems = [];
  const recs = listRecords(dir);
  let prev = null;
  recs.forEach((r, i) => {
    if (r.seq !== i + 1) problems.push(`${r.name}: sequence gap (expected ${String(i + 1).padStart(4, '0')})`);
    let h;
    try { h = readHeader(r.file); } catch (e) { problems.push(`${r.name}: ${e.message}`); prev = r; return; }
    const expectName = prev ? prev.name : null;
    const expectHash = prev ? sha256File(prev.file) : null;
    if (h.prevRecord !== expectName) problems.push(`${r.name}: prevRecord ${h.prevRecord} should be ${expectName}`);
    if (h.prevSha256 !== expectHash) problems.push(`${r.name}: previous record hash does not match (the previous record was edited after this one was started)`);
    if (h.split !== r.split || h.decision !== r.decision || h.kind !== r.kind) problems.push(`${r.name}: header does not match the file name`);
    const lines = readLines(r.file);
    if (lines[lines.length - 1].type !== 'footer') problems.push(`${r.name}: no footer (incomplete or aborted run; the record stays and counts)`);
    prev = r;
  });
  return problems;
}
// The A3 rows that later decisions (HO-2, HO-3a) use. They are READ from the HO-1 record and never recomputed on held-out images (eval-plan 7).
export function a3RowsFromHeldoutRecord(dir, decision = 'HO-1') {
  const rec = listRecords(dir).find((r) => r.split === 'heldout' && r.decision === decision && r.kind === 'images');
  if (!rec) throw new Error(`no held-out record for ${decision}`);
  return readLines(rec.file).filter((l) => l.type === 'row' && !l.set).map((l) => ({ id: l.id, ...l.arms.A3 }));
}
// Rows of one arm from a decision's held-out record, keyed by image id, for the image rows and the challenge rows. The record must be complete (footer).
export function armRowsFromHeldoutRecord(dir, decision, arm) {
  const rec = listRecords(dir).find((r) => r.split === 'heldout' && r.decision === decision && r.kind === 'images');
  if (!rec) throw new Error(`no held-out record for ${decision}`);
  const lines = readLines(rec.file);
  if (lines[lines.length - 1].type !== 'footer') throw new Error(`${rec.name} is incomplete (no footer)`);
  const rows = new Map(), challenge = new Map();
  for (const l of lines) if (l.type === 'row' && l.arms && l.arms[arm]) (l.set === 'challenge' ? challenge : rows).set(l.id, l.arms[arm]);
  return { record: rec.name, sha256: sha256File(rec.file), rows, challenge };
}
export function previousHeldoutFrozen(dir) {
  const held = listRecords(dir).filter((r) => r.split === 'heldout');
  if (!held.length) return null;
  const last = held[held.length - 1];
  const h = readHeader(last.file);
  if (!h.paramsFrozen) throw new Error(`${last.name}: header has no copy of params-frozen.json`);
  return { frozen: h.paramsFrozen, record: last.name };
}
