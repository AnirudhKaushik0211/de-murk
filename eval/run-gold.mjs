// Image run of the request decision HO-3a (gate G3, eval-plan 4 arm A5 and 5.3): for every image-tagged actionable request of the split and every image of
// the split that carries the request's tag, arm A5 (Auto-correct, then the request's expected plan, applied by the product's own lang/plan.mjs and pipeline;
// region parts on the Lite water heuristic, accepted unchanged) is measured against the reference.
//   node eval/run-gold.mjs --split dev [--limit N] [--workers N]      (dev: A3 is computed alongside)
//   node eval/run-gold.mjs --split heldout --decision HO-3a            (held-out: A3 is read from the HO-1 record, never recomputed)
// The held-out run takes no other option, and assertMayStart refuses unless: HO-3a is registered and runnable, it has no earlier held-out record, the four
// committed files are clean, no locked key (core, A4) differs from the previous held-out record, and a completed dev images record exists for the current
// frozen parameters. The per-pair rows of a held-out record are never printed; only the script-generated summary is.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertMayStart, Refusal, gitHead, gitDirty, fileSha256 } from './lib/guard.mjs';
import { createRecord, armRowsFromHeldoutRecord } from './lib/records.mjs';
import { canonical, sha256 } from './lib/frozen.mjs';
import { runPool } from './lib/pool.mjs';
import { goldRequests } from './lib/gold.mjs';
import { goldGate } from './lib/summary-request.mjs';
import { buildFrozen, hashOfFiles, METRIC_FILES, RULE_FILES, REPO_ROOT } from './lib/frozen-sources.mjs';
import { uiebDir, listSet, idOf } from './precheck.mjs';
import { idListHash } from './lib/split.mjs';
import { scanTree } from '../scripts/precommit-scan.mjs';
const E = (rel) => path.join(REPO_ROOT, 'eval', rel);
export async function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  for (let i = 0; i < argv.length; i += 2) if (!['--split', '--decision', '--limit', '--workers'].includes(argv[i])) throw new Refusal('UNKNOWN_ARGUMENT', `unknown argument ${argv[i]}` + ' (there is no override flag)');
  const splitName = get('--split');
  if (splitName !== 'dev' && splitName !== 'heldout') throw new Error('--split dev|heldout is required');
  const decision = splitName === 'dev' ? 'DEV' : get('--decision');
  if (splitName === 'heldout' && (get('--limit') || !decision)) throw new Error('a held-out run needs --decision and takes no --limit');
  const limit = splitName === 'dev' && get('--limit') ? Number(get('--limit')) : null;
  const workers = Number(get('--workers')) || Math.max(1, Math.min(8, os.cpus().length - 2));
  const gates = JSON.parse(fs.readFileSync(E('gates.json'), 'utf8'));
  const frozenText = fs.readFileSync(E('params-frozen.json'), 'utf8');
  const frozen = JSON.parse(frozenText);
  const split = JSON.parse(fs.readFileSync(E('split.json'), 'utf8'));
  if (splitName === 'heldout' && gates.decisions.find((d) => d.id === decision)?.runner !== 'eval/run-gold.mjs') throw new Refusal('WRONG_RUNNER', `${decision} is not run by eval/run-gold.mjs`);
  const fresh = buildFrozen();
  const stale = Object.keys(fresh.keys).filter((k) => canonical(fresh.keys[k].value) !== canonical(frozen.keys[k]?.value));
  if (stale.length) throw new Refusal('PARAMS_STALE', `params-frozen.json does not match the code and sources (${stale.join(', ')})`);
  const imagesUnderEval = scanTree(REPO_ROOT);
  if (imagesUnderEval.length) throw new Refusal('IMAGES_IN_EVAL', imagesUnderEval.join('; '));
  const dir = uiebDir();
  if (idListHash(listSet(dir, 'raw').map(idOf)) !== split.rawIdListSha256) throw new Refusal('DATA_CHANGED', 'the identifier list on disk differs from eval/split.json');
  const guard = assertMayStart({ split: splitName, decision, kind: 'images', recordsDir: E('records'), gates, frozen, repoRoot: REPO_ROOT });
  if (splitName === 'heldout' && gitDirty(REPO_ROOT)) throw new Refusal('DIRTY_TREE', 'the working tree has uncommitted changes; a held-out record must name an exact code commit');
  const requests = goldRequests(JSON.parse(fs.readFileSync(E('requests.json'), 'utf8')).requests, splitName);
  let ids = split[splitName];
  if (limit) ids = ids.slice(0, limit);
  // held-out: the A3 rows come from HO-1 (eval-plan 7: "The A3 numbers used by HO-2 and HO-3a are read from the HO-1 record and are not recomputed")
  const reg = gates.decisions.find((d) => d.id === decision);
  const reads = splitName === 'heldout' ? reg.reads : null;
  let readRows = null;
  if (reads) {
    readRows = armRowsFromHeldoutRecord(E('records'), reads.decision, reads.arms[0]);
    const missing = ids.filter((id) => !readRows.rows.has(id));
    if (missing.length) throw new Refusal('READ_ROWS_MISSING', `${readRows.record} has no A3 row for ${missing.length} images`);
  }
  const auto = Object.fromEntries(Object.entries(frozen.keys).filter(([k]) => k.startsWith('core.auto.')).map(([k, e]) => [k.slice('core.auto.'.length), e.value]));
  const thresholds = frozen.keys['core.tags.thresholds'].value;
  const waterOpts = frozen.keys['request.water_mask'].value;
  const started = new Date();
  const header = {
    arm: 'A5 (gold plan: A3 then the expected plan, lang/plan.mjs; water regions on the Lite heuristic mask, accepted unchanged)', against: 'A3', requests: requests.map((r) => r.id),
    codeCommit: gitHead(REPO_ROOT), codeDirty: !!gitDirty(REPO_ROOT), gatesSha256: fileSha256(E('gates.json')), paramsFrozenFileSha256: sha256(frozenText), paramsFrozenSha256: sha256(canonical(frozen)),
    splitSha256: fileSha256(E('split.json')), requestsSha256: fileSha256(E('requests.json')), metricsSourceSha256: hashOfFiles(METRIC_FILES), rulesSourceSha256: hashOfFiles(RULE_FILES), paramsFrozen: frozen,
    lockedOwnersAtStart: guard.locked, previousHeldoutRecord: guard.previous || null, readsFrom: readRows ? { decision: reads.decision, arms: reads.arms, record: readRows.record, recordSha256: readRows.sha256 } : null,
    setSize: ids.length, limit, machine: { cpu: os.cpus()[0]?.model, logicalCores: os.cpus().length, platform: `${os.platform()} ${os.release()}` }, workers, startedAt: started.toISOString(),
  };
  const rec = createRecord(E('records'), { split: splitName, decision, kind: 'images', header });
  const pairs = [], a3 = new Map();
  try {
    await runPool({
      jobs: ids.map((id) => ({ id })), workerFile: { worker: new URL('./lib/worker-gold.mjs', import.meta.url), module: new URL('./lib/gold.mjs', import.meta.url).href },
      workerData: { dir, auto, requests, thresholds, waterOpts, withA3: !readRows }, size: workers,
      onRow: (row, i) => {
        const A3 = readRows ? readRows.rows.get(row.id) : row.A3;
        a3.set(row.id, A3);
        for (const p of row.pairs) { const line = { id: row.id, ...p, A3de00: A3.de00, ...(readRows ? { readFrom: { A3: readRows.record } } : {}) }; rec.append(line); pairs.push(line); }
        if ((i + 1) % 50 === 0) console.error(`  ${i + 1}/${ids.length}`);
      },
    });
    const summary = { G3: goldGate(pairs, (id) => a3.get(id), gates, requests.map((r) => r.id)), pairs: pairs.length, images: ids.length };
    rec.finish({ endedAt: new Date().toISOString(), durationSec: Math.round((Date.now() - started.getTime()) / 1000), rows: pairs.length, summary });
    fs.mkdirSync(E('results'), { recursive: true });
    fs.writeFileSync(path.join(E('results'), rec.name.replace(/\.jsonl$/, '-summary.json')), JSON.stringify({ record: rec.name, decision, split: splitName, ...summary }, null, 1) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ record: rec.name, ...summary }, null, 1));
  } catch (e) { rec.abort(); throw e; }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(e instanceof Refusal ? `REFUSED ${e.message}` : e.stack || e); process.exit(e instanceof Refusal ? 3 : 1); });
}
