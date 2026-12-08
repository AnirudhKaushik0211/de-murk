// Image run (eval-plan 9.4 to 9.6): arms A0 to A3 and A9 over a split, with every metric, written as an append-only record.
//   node eval/run-images.mjs --split dev [--limit N] [--workers N] [--arms A0,A1,A3]
//   node eval/run-images.mjs --split heldout --decision HO-1
// A held-out run takes no other option. Before it starts, assertMayStart refuses unless: the decision is registered and runnable, it has no earlier
// held-out record of any kind, gates.json / params-frozen.json / split.json / requests.json are committed and clean, no locked key differs from the previous
// held-out record, and a completed dev record for the current frozen parameters exists. There is no flag that skips these checks.
// The per-image rows of a held-out record are never printed; only the script-generated summary is.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertMayStart, Refusal, gitHead, gitDirty, fileSha256 } from './lib/guard.mjs';
import { createRecord } from './lib/records.mjs';
import { canonical, sha256 } from './lib/frozen.mjs';
import { runPool } from './lib/pool.mjs';
import { summarise } from './lib/summary.mjs';
import { ARM_IDS } from './lib/arms.mjs';
import { buildFrozen, hashOfFiles, METRIC_FILES, REPO_ROOT } from './lib/frozen-sources.mjs';
import { uiebDir, listSet, idOf } from './precheck.mjs';
import { idListHash } from './lib/split.mjs';
import { scanTree } from '../scripts/precommit-scan.mjs';

const E = (rel) => path.join(REPO_ROOT, 'eval', rel);
export function parseArgs(argv) {
  const a = { split: null, decision: null, limit: null, workers: Math.max(1, Math.min(8, os.cpus().length - 2)), arms: null, challenge: true };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--split') a.split = argv[++i];
    else if (k === '--decision') a.decision = argv[++i];
    else if (k === '--limit') a.limit = Number(argv[++i]);
    else if (k === '--workers') a.workers = Number(argv[++i]);
    else if (k === '--arms') a.arms = argv[++i].split(',');
    else if (k === '--no-challenge') a.challenge = false;
    else throw new Error(`unknown argument ${k}`);
  }
  return a;
}
export async function main(argv) {
  const args = parseArgs(argv);
  if (args.split !== 'dev' && args.split !== 'heldout') throw new Error('--split dev|heldout is required');
  const gates = JSON.parse(fs.readFileSync(E('gates.json'), 'utf8'));
  const frozenText = fs.readFileSync(E('params-frozen.json'), 'utf8');
  const frozen = JSON.parse(frozenText);
  const split = JSON.parse(fs.readFileSync(E('split.json'), 'utf8'));
  let decision = args.decision, arms = args.arms, challenge = args.challenge, limit = args.limit;
  if (args.split === 'heldout') {
    if (!decision) throw new Error('--decision is required for a held-out run');
    if (limit || args.arms || !args.challenge) throw new Error('a held-out run takes no --limit, --arms or --no-challenge');
    arms = gates.decisions.find((d) => d.id === decision)?.arms || null;
  } else { decision = 'DEV'; arms = arms || [...ARM_IDS]; }
  // the frozen file must describe the code and data that are about to be used
  const fresh = buildFrozen();
  const stale = Object.keys(fresh.keys).filter((k) => canonical(fresh.keys[k].value) !== canonical(frozen.keys[k]?.value));
  if (stale.length) throw new Refusal('PARAMS_STALE', `params-frozen.json does not match the code and sources (${stale.join(', ')}); run node eval/lib/frozen-sources.mjs, test and commit`);
  const imagesUnderEval = scanTree(REPO_ROOT);
  if (imagesUnderEval.length) throw new Refusal('IMAGES_IN_EVAL', imagesUnderEval.join('; '));
  const dir = uiebDir();
  const rawIds = listSet(dir, 'raw').map(idOf), chIds = listSet(dir, 'challenging').map(idOf);
  if (idListHash(rawIds) !== split.rawIdListSha256 || idListHash(chIds) !== split.challengeIdListSha256) throw new Refusal('DATA_CHANGED', 'the identifier lists on disk differ from eval/split.json');
  const guard = assertMayStart({ split: args.split, decision, kind: 'images', recordsDir: E('records'), gates, frozen, repoRoot: REPO_ROOT });
  if (args.split === 'heldout' && gitDirty(REPO_ROOT)) throw new Refusal('DIRTY_TREE', 'the working tree has uncommitted changes; a held-out record must name an exact code commit');
  let ids = split[args.split];
  if (limit) ids = ids.slice(0, limit);
  const auto = Object.fromEntries(Object.entries(frozen.keys).filter(([k]) => k.startsWith('core.auto.')).map(([k, e]) => [k.slice('core.auto.'.length), e.value]));
  const started = new Date();
  const pkg = (n) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'node_modules', n, 'package.json'), 'utf8')).version;
  const header = {
    codeCommit: gitHead(REPO_ROOT), codeDirty: !!gitDirty(REPO_ROOT),
    gatesSha256: fileSha256(E('gates.json')), paramsFrozenFileSha256: sha256(frozenText), paramsFrozenSha256: sha256(canonical(frozen)), splitSha256: fileSha256(E('split.json')), requestsSha256: fileSha256(E('requests.json')),
    metricsSourceSha256: hashOfFiles(METRIC_FILES), paramsFrozen: frozen, lockedOwnersAtStart: guard.locked, previousHeldoutRecord: guard.previous || null,
    arms, setSize: ids.length, limit: limit || null, challenge: !!challenge && !limit,
    libs: { node: process.version, pngjs: pkg('pngjs'), 'jpeg-js': pkg('jpeg-js') }, seeds: { bootstrap: frozen.keys['core.stats.bootstrap'].value.seed },
    machine: { cpu: os.cpus()[0]?.model, logicalCores: os.cpus().length, memoryGB: Math.round(os.totalmem() / 2 ** 30), platform: `${os.platform()} ${os.release()}` },
    workers: args.workers, startedAt: started.toISOString(),
  };
  const rec = createRecord(E('records'), { split: args.split, decision, kind: 'images', header });
  const rows = [], chRows = [];
  try {
    await runPool({ jobs: ids.map((id) => ({ id })), workerFile: 'inline', workerData: { dir, auto, arms }, size: args.workers, onRow: (row, i) => { rec.append(row); rows.push(row); if ((i + 1) % 25 === 0) console.error(`  ${i + 1}/${ids.length}`); } });
    if (challenge && !limit) {
      await runPool({ jobs: split.challenge.map((id) => ({ id, challenge: true })), workerFile: 'inline', workerData: { dir, auto, arms }, size: args.workers, onRow: (row) => { rec.append(row); chRows.push(row); } });
    }
    const summary = summarise(rows, chRows, gates, { arms });
    rec.finish({ endedAt: new Date().toISOString(), durationSec: Math.round((Date.now() - started.getTime()) / 1000), rows: rows.length, challengeRows: chRows.length, summary });
    const resultsDir = E('results');
    fs.mkdirSync(resultsDir, { recursive: true });
    fs.writeFileSync(path.join(resultsDir, rec.name.replace(/\.jsonl$/, '-summary.json')), JSON.stringify({ record: rec.name, decision, split: args.split, ...summary }, null, 1) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ record: rec.name, ...summary }, null, 1));
  } catch (e) {
    rec.abort(); // the record stays as written, without a footer; it still counts as a run
    throw e;
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(e instanceof Refusal ? `REFUSED ${e.message}` : e.stack || e); process.exit(e instanceof Refusal ? 3 : 1); });
}
