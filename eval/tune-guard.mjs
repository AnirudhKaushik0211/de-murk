// Test guard of eval/TUNING-PROTOCOL.md (with Amendment A1): if the tuned constants break the repository's synthetic acceptance tests (AC-07, AC-10),
// walk back toward the starting values until they pass, key by key in the declared tuning order, one grid point at a time. Dev split only.
// Leaves src/pipeline/analyse.mjs with the final constants. Writes eval/results/tuning-guard.json (numbers only).
//   node eval/tune-guard.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TUNING, makeScorer } from './tune.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const SRC = path.join(root, 'src/pipeline/analyse.mjs');
const RE = /export const AUTO = Object\.freeze\(\{[^}]*\}\);/;
const ORDER = ['redGain', 'wbStrength', 'levelsStrength', 'clip', 'hazeGain', 'hazeCap', 'contrast', 'saturation']; // property order of AUTO in the source
export function autoLine(v) { return `export const AUTO = Object.freeze({ ${ORDER.map((k) => `${k}: ${v[k]}`).join(', ')} });`; }
export function walkSequence(tuned, start, order = TUNING.order) {
  const seq = [{ ...tuned }];
  const cur = { ...tuned };
  for (const [key, grid] of order) {
    if (cur[key] === start[key]) continue;
    let i = grid.indexOf(cur[key]);
    const j = grid.indexOf(start[key]);
    if (i < 0 || j < 0) throw new Error(`${key}: value not on the declared grid`);
    while (i !== j) { i += i < j ? 1 : -1; cur[key] = grid[i]; seq.push({ ...cur }); }
  }
  return seq;
}
function syntheticTestsPass() {
  try { execFileSync('node', ['--test', 'test/synthetic.test.mjs'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }); return true; } catch { return false; }
}
async function main() {
  const tuning = JSON.parse(fs.readFileSync(path.join(here, 'results/tuning-dev.json'), 'utf8'));
  const original = fs.readFileSync(SRC, 'utf8');
  const { score, close } = await makeScorer();
  const steps = [];
  let final = null;
  try {
    for (const cfg of walkSequence(tuning.final, tuning.start)) {
      fs.writeFileSync(SRC, original.replace(RE, autoLine(cfg)));
      const pass = syntheticTestsPass();
      const objective = await score(cfg);
      steps.push({ config: cfg, syntheticTestsPass: pass, devObjective: objective });
      console.error(`${JSON.stringify(cfg)} tests ${pass ? 'PASS' : 'FAIL'} dev objective ${objective.toFixed(4)}`);
      if (pass) { final = cfg; break; }
    }
    if (!final) throw new Error('no configuration on the walk passes the synthetic tests');
    fs.writeFileSync(SRC, original.replace(RE, autoLine(final)));
  } catch (e) { fs.writeFileSync(SRC, original); throw e; } finally { close(); }
  fs.writeFileSync(path.join(here, 'results/tuning-guard.json'), JSON.stringify({ protocol: 'eval/TUNING-PROTOCOL.md Amendment A1', tuned: tuning.final, start: tuning.start, steps, final }, null, 1) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ final }, null, 1));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.stack || e); process.exit(1); });
