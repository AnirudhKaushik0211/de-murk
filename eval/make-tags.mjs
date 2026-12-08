// Writes eval/tags.json: thresholds of the image tags (eval-plan 5.3) computed from the RAW-image statistics of the DEV images of a completed dev record.
// The statistics are the ones stored in the record rows (they do not depend on the Auto-correct constants). Run once, before HO-1.
//   node eval/make-tags.mjs <dev record file name>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readHeader, readLines } from './lib/records.mjs';
import { tagThresholds, tagsOf, TAGS, TAG_QUANTILE } from './lib/tags.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const name = process.argv[2];
if (!name) { console.error('usage: node eval/make-tags.mjs <dev record file name in eval/records>'); process.exit(2); }
const file = path.join(here, 'records', name);
const h = readHeader(file);
if (h.split !== 'dev' || h.limit) throw new Error('needs a complete dev record');
const rows = readLines(file).filter((l) => l.type === 'row' && !l.set);
const thresholds = tagThresholds(rows.map((r) => r.stats));
const counts = Object.fromEntries(Object.keys(TAGS).map((t) => [t, rows.filter((r) => tagsOf(r.stats, thresholds).includes(t)).length]));
const out = { v: 1, source: `eval/records/${name}`, quantile: TAG_QUANTILE, devImages: rows.length, thresholds, devImagesPerTag: counts };
fs.writeFileSync(path.join(here, 'tags.json'), JSON.stringify(out, null, 1) + '\n', { flag: 'wx' });
console.log(JSON.stringify(counts));
