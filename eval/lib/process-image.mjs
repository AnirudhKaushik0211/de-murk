// One image through arms A0..A3 and A9 and all metrics: a pure function of the files, the frozen Auto-correct constants and the arm list.
// Returns numbers only (identifier, size, tag statistics, per-arm metrics, fitted parameters). Used by the single-thread path, the workers and the tests.
import path from 'node:path';
import { decodeFile } from './decode.mjs';
import { renderArms } from './arms.mjs';
import { tagStats } from './tags.mjs';
import { prepareReference, measure, measureNoReference } from '../metrics/index.mjs';
import { SETS } from '../precheck.mjs';
const round = (x, d = 6) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : x);
const roundRow = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v]));
const nums = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, round(v)]));
export function processImage({ dir, id, ext = '.png', auto, arms, depth = null }) {
  const raw = decodeFile(path.join(dir, ...SETS.raw.split('/'), id + ext));
  const ref = decodeFile(path.join(dir, ...SETS.reference.split('/'), id + ext));
  if (raw.width !== ref.width || raw.height !== ref.height) throw new Error(`${id}: raw and reference sizes differ`);
  const { out, info } = renderArms(raw, ref, { auto, arms, depth });
  const pr = prepareReference(ref);
  const row = { id, w: raw.width, h: raw.height, stats: nums(tagStats(raw)), arms: {} };
  for (const a of arms) row.arms[a] = roundRow(measure(out[a], pr));
  if (info.A3) row.a3_state = { red_recovery: info.A3.global.red_recovery, dehaze: info.A3.global.dehaze, contrast: info.A3.global.contrast, saturation: info.A3.global.saturation };
  if (info.A9) row.oracle = nums(info.A9.values);
  if (info.A4) row.depth = roundRow(info.A4);
  return row;
}
// Challenge images have no reference: no-reference metrics only (eval-plan 3).
export function processChallenge({ dir, id, ext = '.png', auto, arms, depth = null }) {
  const raw = decodeFile(path.join(dir, ...SETS.challenging.split('/'), id + ext));
  const wanted = arms.filter((a) => a !== 'A9'); // the oracle needs a reference
  const { out, info } = renderArms(raw, null, { auto, arms: wanted, depth });
  const row = { set: 'challenge', id, w: raw.width, h: raw.height, arms: {} };
  for (const a of wanted) row.arms[a] = roundRow(measureNoReference(out[a]));
  if (info.A4) row.depth = roundRow(info.A4);
  return row;
}
