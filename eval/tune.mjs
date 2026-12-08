// Dev-only tuning of the Auto-correct constants, exactly as declared in eval/TUNING-PROTOCOL.md (committed before the first dev run).
// Uses only the dev split; it cannot be pointed at the held-out split. Writes eval/results/tuning-dev.json (numbers only) and prints the winners.
//   node eval/tune.mjs [--workers N]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { AUTO } from '../src/pipeline/analyse.mjs';
import { medianOf } from './lib/stats.mjs';
import { uiebDir } from './precheck.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
export const TUNING = Object.freeze({
  minImprovement: 0.01,
  order: Object.freeze([
    ['hazeGain', [0, 0.1, 0.3, 0.6, 1.0]],
    ['wbStrength', [0.5, 0.75, 1.0]],
    ['levelsStrength', [0, 0.25, 0.5, 0.75, 1.0]],
    ['clip', [0.002, 0.005, 0.01, 0.02]],
    ['redGain', [0.6, 1.2, 1.8]],
    ['contrast', [0, 0.15, 0.3]],
    ['saturation', [0, 0.1, 0.2, 0.3]],
  ]),
});
// Pure selection rule (tested): among candidates that beat the current best by more than minImprovement, the lowest objective wins; ties keep the earlier one.
export function pickCandidate(current, currentScore, candidates, minImprovement = TUNING.minImprovement) {
  let best = { value: current, score: currentScore };
  for (const c of candidates) {
    if (c.score < currentScore - minImprovement && c.score < best.score) best = { value: c.value, score: c.score };
  }
  return best;
}
// Scorer over the dev images: workers each hold a shard (512 px reductions, analysis, reference Lab); score(auto) is the dev objective.
export async function makeScorer(nw = Math.max(1, Math.min(8, os.cpus().length - 2))) {
  const split = JSON.parse(fs.readFileSync(path.join(here, 'split.json'), 'utf8'));
  const ids = split.dev; // the dev split only
  const shards = Array.from({ length: nw }, (_, k) => ids.filter((_, i) => i % nw === k));
  const workers = await Promise.all(shards.map((s) => new Promise((resolve, reject) => {
    const w = new Worker(new URL('./lib/worker-tune.mjs', import.meta.url), { workerData: { dir: uiebDir(), ids: s } });
    w.once('message', () => resolve(w)); w.once('error', reject);
  })));
  const score = (auto) => Promise.all(workers.map((w) => new Promise((resolve) => { w.once('message', (m) => resolve(m.scores)); w.postMessage({ auto }); }))).then((parts) => medianOf(parts.flat()));
  return { score, images: ids.length, close: () => workers.forEach((w) => w.terminate()) };
}
async function main() {
  const wi = process.argv.indexOf('--workers');
  const { score, images, close } = await makeScorer(wi >= 0 ? Number(process.argv[wi + 1]) : undefined);
  const ids = { length: images };
  const t0 = Date.now();
  let cur = { ...AUTO };
  let curScore = await score(cur);
  const log = { protocol: 'eval/TUNING-PROTOCOL.md', split: 'dev', images: ids.length, objective: 'median over dev images of mean CIEDE2000 (A3 vs reference) at <= 512 px', start: { ...cur }, startScore: curScore, steps: [] };
  console.error(`start ${curScore.toFixed(4)} ${JSON.stringify(cur)}`);
  for (const [key, values] of TUNING.order) {
    const cands = [];
    for (const v of values) {
      const trial = key === 'clip' ? { ...cur, clip: v } : { ...cur, [key]: v };
      cands.push({ value: v, score: v === cur[key] ? curScore : await score(trial) });
    }
    const pick = pickCandidate(cur[key], curScore, cands);
    log.steps.push({ key, before: cur[key], beforeScore: curScore, candidates: cands, chosen: pick.value, chosenScore: pick.score });
    console.error(`${key}: ${cands.map((c) => `${c.value}=${c.score.toFixed(4)}`).join('  ')} -> ${pick.value}`);
    cur = { ...cur, [key]: pick.value }; curScore = pick.score;
  }
  log.final = cur; log.finalScore = curScore; log.seconds = Math.round((Date.now() - t0) / 1000);
  fs.mkdirSync(path.join(here, 'results'), { recursive: true });
  fs.writeFileSync(path.join(here, 'results', 'tuning-dev.json'), JSON.stringify(log, null, 1) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ final: cur, startScore: log.startScore, finalScore: curScore, seconds: log.seconds }, null, 1));
  close();
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.stack || e); process.exit(1); });
