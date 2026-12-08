// Writes eval/split.json from the actual identifier lists on disk (eval-plan 3). Run once, before any image is processed; the file is then committed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeSplit } from './lib/split.mjs';
import { listSet, idOf, uiebDir, EXPECTED_COUNTS } from './precheck.mjs';
const dir = uiebDir();
const raw = listSet(dir, 'raw').map(idOf);
const ref = listSet(dir, 'reference').map(idOf);
const ch = listSet(dir, 'challenging').map(idOf);
if (raw.length !== EXPECTED_COUNTS.raw || ref.length !== EXPECTED_COUNTS.reference || ch.length !== EXPECTED_COUNTS.challenging) { console.error('COUNT MISMATCH: stop and report'); process.exit(2); }
if (raw.join('\n') !== ref.join('\n')) { console.error('raw and reference identifier lists differ'); process.exit(2); }
const split = computeSplit(raw, ch);
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'split.json');
fs.writeFileSync(out, JSON.stringify(split, null, 1) + '\n', { flag: 'wx' });
console.log(JSON.stringify(split.counts), split.rawIdListSha256);
