import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickCandidate, TUNING } from '../eval/tune.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('tuning: a candidate must beat the current score by more than 0.01 dE00; the lowest objective wins; ties keep the earlier candidate', () => {
  const c = (value, score) => ({ value, score });
  assert.equal(pickCandidate(0.1, 5, [c(0, 4.995), c(0.3, 4.991)]).value, 0.1, 'an improvement of 0.009 is noise');
  assert.equal(pickCandidate(0.1, 5, [c(0, 4.9), c(0.3, 4.5), c(0.6, 4.5)]).value, 0.3, 'lowest wins, a tie keeps the earlier one');
  assert.equal(pickCandidate(0.1, 5, [c(0, 5.2), c(0.3, 6)]).value, 0.1, 'worse candidates never win');
});
test('tuning: the declared order and grids match eval/TUNING-PROTOCOL.md, and the script reads the dev split only', () => {
  assert.deepEqual(TUNING.order.map(([k]) => k), ['hazeGain', 'wbStrength', 'levelsStrength', 'clip', 'redGain', 'contrast', 'saturation']);
  const md = fs.readFileSync(path.join(root, 'eval/TUNING-PROTOCOL.md'), 'utf8');
  for (const s of ['0, 0.1, 0.3, 0.6, 1.0', '0.5, 0.75, 1.0', '0, 0.25, 0.5, 0.75, 1.0', '0.002, 0.005, 0.01, 0.02', '0.6, 1.2, 1.8', '0, 0.15, 0.3', '0, 0.1, 0.2, 0.3']) assert.ok(md.includes(s), s);
  for (const [k, g] of TUNING.order) assert.ok(md.includes(g.join(', ')), `${k} grid`);
  const src = fs.readFileSync(path.join(root, 'eval/tune.mjs'), 'utf8');
  assert.ok(src.includes('const ids = split.dev;'));
  assert.ok(!/split\.heldout/.test(src));
  const worker = fs.readFileSync(path.join(root, 'eval/lib/worker-tune.mjs'), 'utf8');
  assert.ok(!/heldout/.test(worker));
});
