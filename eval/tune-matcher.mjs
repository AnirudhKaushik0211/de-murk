// Matcher threshold choice on the DEV requests only (eval/TUNING-PROTOCOL.md Amendment A2). Writes eval/results/matcher-tuning-dev.json, or the next free
// name matcher-tuning-dev-<n>.json when an earlier run exists (results are never overwritten; every run stays on record).
//   node eval/tune-matcher.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchRequest, MATCHER_GRID } from '../src/lang/matcher.mjs';
import { nodeIndex, embedNode, matcherFileSha256 } from './lib/embed-node.mjs';
import { scoreParse } from './lib/parse-score.mjs';
import { REPO_ROOT } from './lib/frozen-sources.mjs';
const E = (rel) => path.join(REPO_ROOT, 'eval', rel);
export function memoEmbed() {
  const memo = new Map();
  return async (texts) => {
    const miss = texts.filter((t) => !memo.has(t));
    if (miss.length) { const v = await embedNode(miss); miss.forEach((t, i) => memo.set(t, v[i])); }
    return texts.map((t) => memo.get(t));
  };
}
// Counts of the pre-declared choice rule for one set of scored rows.
export function tuningCounts(rows) {
  let wrong = 0, unneeded = 0, exact = 0;
  for (const r of rows) {
    const actionable = 'ABC'.includes(r.tier);
    if (actionable && r.editExecuted && !r.exact) wrong++;
    if (!actionable && r.editExecuted) wrong++;
    if (actionable && r.outcome === 'clarify') unneeded++;
    if (r.exact) exact++;
  }
  return { wrongActions: wrong, unneededClarifications: unneeded, exact };
}
export function chooseCombination(results) {
  const mid = { tau_hi: 1, tau_lo: 1, delta: 1 };
  const dist = (c) => Object.keys(mid).reduce((s, k) => s + Math.abs(MATCHER_GRID[k].indexOf(c[k]) - mid[k]), 0);
  return results.slice().sort((a, b) => a.wrongActions - b.wrongActions || a.unneededClarifications - b.unneededClarifications || b.exact - a.exact || dist(a.thresholds) - dist(b.thresholds) || a.order - b.order)[0];
}
async function main() {
  const previous = [];
  let out = E('results/matcher-tuning-dev.json');
  for (let k = 2; fs.existsSync(out); k++) { previous.push(path.basename(out)); out = E(`results/matcher-tuning-dev-${k}.json`); }
  const ri = process.argv.indexOf('--reason');
  const reason = ri >= 0 ? process.argv[ri + 1] : null;
  if (previous.length && !reason) throw new Error('a repeated tuning run needs --reason <text>');
  const exemplars = JSON.parse(fs.readFileSync(E('exemplars.json'), 'utf8')).exemplars;
  const requests = JSON.parse(fs.readFileSync(E('requests.json'), 'utf8')).requests.filter((r) => r.split === 'dev');
  const index = await nodeIndex(exemplars);
  const embed = memoEmbed();
  const results = [];
  let order = 0;
  for (const tau_hi of MATCHER_GRID.tau_hi) for (const tau_lo of MATCHER_GRID.tau_lo) for (const delta of MATCHER_GRID.delta) {
    const thresholds = { tau_hi, tau_lo, delta };
    const rows = [];
    for (const r of requests) rows.push(scoreParse(r, await matchRequest(r.text, { embed, index, thresholds })));
    results.push({ order: order++, thresholds, ...tuningCounts(rows) });
  }
  const best = chooseCombination(results);
  const res = { split: 'dev', n: requests.length, previous, reason, embedding: 'one text per call (src/lang/matcher.mjs embedEach)', rule: 'fewest wrong actions, then fewest unneeded clarifications, then most exact, then closest to the provisional values (TUNING-PROTOCOL Amendment A2)', grid: MATCHER_GRID, model: { repo: 'Xenova/all-MiniLM-L6-v2', file: 'onnx/model_quantized.onnx', sha256: matcherFileSha256(), runtime: 'onnxruntime-node CPU via transformers.js 3.8.1' }, chosen: best.thresholds, chosenCounts: { wrongActions: best.wrongActions, unneededClarifications: best.unneededClarifications, exact: best.exact }, results, when: new Date().toISOString() };
  fs.writeFileSync(out, JSON.stringify(res, null, 1) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ chosen: res.chosen, counts: res.chosenCounts }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.stack || e); process.exit(1); });
