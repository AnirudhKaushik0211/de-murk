import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertMayStart, Refusal } from '../eval/lib/guard.mjs';
import { verifyChain, listRecords, readHeader, readLines, heldoutRecords } from '../eval/lib/records.mjs';
import { canonical, sha256 } from '../eval/lib/frozen.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'eval', 'records');
const gates = JSON.parse(fs.readFileSync(path.join(root, 'eval/gates.json'), 'utf8'));
const frozen = JSON.parse(fs.readFileSync(path.join(root, 'eval/params-frozen.json'), 'utf8'));

test('the committed record chain is intact (sequence, previous-record hashes, header and name agree)', () => {
  assert.deepEqual(verifyChain(dir), []);
});
test('HO-1: at most one held-out record, and when it exists the real guard refuses another HO-1 run (no override)', () => {
  const held = heldoutRecords(dir).filter((r) => r.decision === 'HO-1');
  assert.ok(held.length <= 1, 'HO-1 must have exactly one held-out record at most');
  if (held.length === 1) {
    assert.throws(() => assertMayStart({ split: 'heldout', decision: 'HO-1', kind: 'images', recordsDir: dir, gates, frozen, git: { clean: true, problems: [] } }), (e) => e instanceof Refusal && e.code === 'ALREADY_RUN');
  }
});
test('every record header names the exact frozen parameters it used, and a held-out header stores a full copy whose hash matches', () => {
  for (const r of listRecords(dir)) {
    const h = readHeader(r.file);
    assert.ok(h.paramsFrozenSha256, r.name);
    if (h.paramsFrozen) assert.equal(sha256(canonical(h.paramsFrozen)), h.paramsFrozenSha256, r.name);
    if (r.split === 'heldout') { assert.ok(h.paramsFrozen && h.gatesSha256 && h.splitSha256 && h.codeCommit, r.name); assert.equal(h.codeDirty, false, 'held-out run on a clean tree'); }
  }
});
test('a held-out record contains only held-out identifiers (and the 60 challenging ones as a separate set), never a dev identifier', () => {
  const split = JSON.parse(fs.readFileSync(path.join(root, 'eval/split.json'), 'utf8'));
  const dev = new Set(split.dev), held = new Set(split.heldout), ch = new Set(split.challenge);
  for (const r of listRecords(dir).filter((x) => x.kind === 'images')) {
    const rows = readLines(r.file).filter((l) => l.type === 'row');
    for (const row of rows) {
      if (row.set === 'challenge') assert.ok(ch.has(row.id), row.id);
      else if (r.split === 'heldout') assert.ok(held.has(row.id) && !dev.has(row.id), `${r.name} ${row.id}`);
      else assert.ok(dev.has(row.id), `${r.name} ${row.id}`);
    }
    if (r.split === 'heldout') assert.equal(rows.filter((x) => !x.set).length, held.size, 'every held-out image appears exactly once');
  }
});
test('records contain numbers and identifiers only (no pixel data, no file paths)', () => {
  for (const r of listRecords(dir).filter((x) => x.kind === 'images')) {
    const rows = readLines(r.file).filter((l) => l.type === 'row');
    for (const row of rows) {
      const s = JSON.stringify(row);
      assert.ok(s.length < 2000, `${r.name} row too large`);
      assert.ok(!/[A-Za-z]:\\|\.png|\.jpg|data:image/i.test(s), `${r.name} row contains a path or image reference`);
    }
  }
});
