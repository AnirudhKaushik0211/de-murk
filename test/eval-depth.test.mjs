// Arm A4 and decision HO-2 (M8; eval-plan 4, 7): A4 is A3 with the depth path, HO-2 reads the A3 rows from the HO-1 record and computes only A4,
// G2 follows the pre-registered conditions, and the A4 keys lock once HO-2 has a record.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { fileURLToPath } from 'node:url';
import { processImage, processChallenge } from '../eval/lib/process-image.mjs';
import { createRecord, armRowsFromHeldoutRecord } from '../eval/lib/records.mjs';
import { armsToCompute } from '../eval/run-images.mjs';
import { depthGate, summarise } from '../eval/lib/summary.mjs';
import { diffFrozen, lockedOwners } from '../eval/lib/frozen.mjs';
import { buildFrozen } from '../eval/lib/frozen-sources.mjs';
import { AUTO } from '../src/pipeline/analyse.mjs';
import { DEPTH_TRANSFORM } from '../src/pipeline/depth.mjs';
const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'uwe-a4-'));
const gates = JSON.parse(fs.readFileSync(new URL('../eval/gates.json', import.meta.url), 'utf8'));
function synthDir() {
  const dir = tmpdir();
  for (const sub of ['raw/raw-890', 'reference/reference-890', 'challenging/challenging-60']) fs.mkdirSync(path.join(dir, ...sub.split('/')), { recursive: true });
  const w = 96, h = 64;
  const img = (f) => { const p = new PNG({ width: w, height: h }); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; const c = f(x, y); p.data[i] = c[0]; p.data[i + 1] = c[1]; p.data[i + 2] = c[2]; p.data[i + 3] = 255; } return PNG.sync.write(p); };
  // a scene that fades with the row index (far = top) and has dark pixels in every patch
  const raw = (x, y) => { const z = 1 - y / h; const t = [Math.exp(-2.2 * z), Math.exp(-0.6 * z), Math.exp(-0.3 * z)]; const J = (x + y) % 7 === 0 ? 0 : 0.7; return [0, 1, 2].map((c) => Math.round(255 * (J * t[c] + [0.05, 0.35, 0.45][c] * (1 - t[c])))); };
  fs.writeFileSync(path.join(dir, 'raw/raw-890/s1.png'), img(raw));
  fs.writeFileSync(path.join(dir, 'reference/reference-890/s1.png'), img((x, y) => [150, 140, 130]));
  fs.writeFileSync(path.join(dir, 'challenging/challenging-60/c1.png'), img(raw));
  return { dir, w, h };
}
test('A4 without a usable depth fit renders exactly as A3; with a fit it records the fit; it needs a depth map', () => {
  const { dir, w, h } = synthDir();
  const flat = { width: 37, height: 25, data: new Float32Array(37 * 25).fill(1) };
  const r = processImage({ dir, id: 's1', auto: AUTO, arms: ['A3', 'A4'], depth: flat });
  assert.deepEqual(r.arms.A4, r.arms.A3, 'rejected depth: the Lite estimate, byte-identical metrics');
  assert.equal(r.depth.used, false);
  const near = { width: w, height: h, data: Float32Array.from({ length: w * h }, (_, i) => 1 / (1.1 - Math.floor(i / w) / h)) }; // inverse depth, larger at the bottom
  const r2 = processImage({ dir, id: 's1', auto: AUTO, arms: ['A4'], depth: near });
  assert.deepEqual(Object.keys(r2.arms), ['A4'], 'only the requested arm is computed');
  assert.equal(typeof r2.depth.used, 'boolean');
  assert.throws(() => processImage({ dir, id: 's1', auto: AUTO, arms: ['A4'] }), /needs a depth map/);
  const c = processChallenge({ dir, id: 'c1', auto: AUTO, arms: ['A4'], depth: flat });
  assert.ok(Number.isFinite(c.arms.A4.uciqe));
});
test('HO-2 computes only A4 and READS A3 from the HO-1 record (rows and challenge rows), exactly as stored', () => {
  const reg = gates.decisions.find((d) => d.id === 'HO-2');
  assert.deepEqual(armsToCompute(reg.arms, reg.reads), ['A4']);
  assert.deepEqual(armsToCompute(['A3', 'A4'], null), ['A3', 'A4'], 'a dev run computes both');
  const dir = tmpdir();
  const rec = createRecord(dir, { split: 'heldout', decision: 'HO-1', kind: 'images', header: {} });
  rec.append({ id: 'a', arms: { A3: { de00: 11.25 }, A1: { de00: 1 } } });
  rec.append({ set: 'challenge', id: 'c', arms: { A3: { uciqe: 0.5 } } });
  const half = armRowsFromHeldoutRecord.bind(null, dir, 'HO-1', 'A3');
  assert.throws(half, /incomplete/, 'an HO-1 record without a footer is not used');
  rec.finish({});
  const got = half();
  assert.deepEqual(got.rows.get('a'), { de00: 11.25 });
  assert.deepEqual(got.challenge.get('c'), { uciqe: 0.5 });
  assert.match(got.record, /heldout-HO-1-images/);
  assert.throws(() => armRowsFromHeldoutRecord(tmpdir(), 'HO-1', 'A3'), /no held-out record/);
  // the real HO-1 record holds an A3 row for every held-out and challenge image
  const real = armRowsFromHeldoutRecord(fileURLToPath(new URL('../eval/records/', import.meta.url)), 'HO-1', 'A3');
  const split = JSON.parse(fs.readFileSync(new URL('../eval/split.json', import.meta.url), 'utf8'));
  assert.equal(split.heldout.filter((id) => real.rows.has(id)).length, split.heldout.length);
  assert.equal(split.challenge.filter((id) => real.challenge.has(id)).length, split.challenge.length);
});
test('G2 follows the pre-registered conditions: 0.3 median improvement, interval above 0, at most 5 % worse by more than 3', () => {
  const rows = (diffs) => diffs.map((d, i) => ({ id: String(i), arms: { A3: { de00: 10 }, A4: { de00: 10 - d } }, depth: { used: d !== 0 } }));
  const pass = depthGate(rows(Array.from({ length: 200 }, (_, i) => 0.5 + (i % 5) * 0.1)), gates);
  assert.equal(pass.pass, true);
  const ties = depthGate(rows(new Array(200).fill(0)), gates);
  assert.equal(ties.pass, false);
  assert.equal(ties.wording, 'Monocular depth did not improve colour correction on underwater images.');
  assert.equal(ties.depthUsed.k, 0);
  const tail = depthGate(rows(Array.from({ length: 200 }, (_, i) => (i < 20 ? -4 : 1))), gates);
  assert.equal(tail.conditions.shareWorseBy3, false);
  assert.equal(tail.conditions.medianImprovement, true);
  // a HO-2 style summary (A3 and A4 only) has G2 and no G1 or G7
  const s = summarise(rows(new Array(10).fill(0.4)).map((r) => ({ ...r, arms: { A3: { ...r.arms.A3, psnr: 1, ssim: 1, uciqe: 1, uiqm: 1, clip: 0 }, A4: { ...r.arms.A4, psnr: 1, ssim: 1, uciqe: 1, uiqm: 1, clip: 0 } } })), [], gates, { arms: ['A3', 'A4'] });
  assert.ok(s.G2 && !s.G1 && !s.G7);
});
test('A4 keys: the frozen file names the depth file hash and the transform of design 7.2; they lock after HO-2 while core stays locked', () => {
  const f = buildFrozen();
  assert.match(f.keys['A4.depth.model'].value.sha256 || '', /^[0-9a-f]{64}$/);
  assert.deepEqual(f.keys['A4.depth.transform'].value, { ...DEPTH_TRANSFORM });
  const changed = JSON.parse(JSON.stringify(f));
  changed.keys['A4.depth.transform'].value.patch = 32;
  assert.equal(diffFrozen(f, changed, lockedOwners(['HO-1'])).ok, true, 'A4 may change before HO-2 (dev only)');
  assert.equal(diffFrozen(f, changed, lockedOwners(['HO-1', 'HO-2'])).ok, false, 'A4 is locked once HO-2 has a record');
  const core = JSON.parse(JSON.stringify(f));
  core.keys['core.auto.hazeGain'].value = 0.2;
  assert.equal(diffFrozen(f, core, lockedOwners(['HO-1', 'HO-2'])).ok, false);
});
