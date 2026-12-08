// Parse run (eval-plan 9.3). In M7 only the LITE rule phrase box exists, it is pure code, and only the DEV split may run. Held-out parse decisions
// (HO-3a/b/c) belong to M9, where every level is installed and each decision gets exactly one run; here they are registered but not runnable, and this
// script has no flag that changes that.
//   node eval/run-parse.mjs --split dev [--level lite|standard]
// M8 adds the STANDARD on-device matcher (AI): MiniLM embeddings from onnxruntime-node (eval/lib/embed-node.mjs) and src/lang/matcher.mjs with the
// thresholds frozen in params-frozen.json. Still DEV only: the held-out parse decisions are M9.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRequest } from '../src/lang/rules.mjs';
import { assertMayStart, Refusal, gitHead, gitDirty, fileSha256 } from './lib/guard.mjs';
import { createRecord } from './lib/records.mjs';
import { canonical, sha256 } from './lib/frozen.mjs';
import { buildFrozen, hashOfFiles, RULE_FILES, REPO_ROOT } from './lib/frozen-sources.mjs';
import { scoreParse, summariseParse } from './lib/parse-score.mjs';
import { matchRequest, MATCHER_THRESHOLDS } from '../src/lang/matcher.mjs';
const E = (rel) => path.join(REPO_ROOT, 'eval', rel);
export async function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const split = get('--split'), decision = get('--decision') || 'DEV', level = get('--level') || 'lite';
  if (level !== 'lite' && level !== 'standard') throw new Error('--level lite|standard');
  const gates = JSON.parse(fs.readFileSync(E('gates.json'), 'utf8'));
  const frozenText = fs.readFileSync(E('params-frozen.json'), 'utf8');
  const frozen = JSON.parse(frozenText);
  assertMayStart({ split, decision: split === 'dev' ? 'DEV' : decision, kind: 'parse', recordsDir: E('records'), gates, frozen, repoRoot: REPO_ROOT });
  if (split !== 'dev') throw new Refusal('HELDOUT_PARSE_NOT_IN_M7', 'held-out parse decisions belong to M9');
  const fresh = buildFrozen();
  const stale = Object.keys(fresh.keys).filter((k) => canonical(fresh.keys[k].value) !== canonical(frozen.keys[k]?.value));
  if (stale.length) throw new Refusal('PARAMS_STALE', `params-frozen.json does not match the code and sources (${stale.join(', ')})`);
  const requests = JSON.parse(fs.readFileSync(E('requests.json'), 'utf8')).requests.filter((r) => r.split === 'dev');
  const started = new Date();
  const header = {
    level: level === 'lite' ? 'LITE rule phrase box (image processing, not AI)' : 'STANDARD on-device matcher (AI): Xenova/all-MiniLM-L6-v2 q8 embeddings, onnxruntime-node CPU, src/lang/matcher.mjs', matcherThresholds: level === 'standard' ? MATCHER_THRESHOLDS : null, rulesSourceSha256: hashOfFiles(RULE_FILES), codeCommit: gitHead(REPO_ROOT), codeDirty: !!gitDirty(REPO_ROOT),
    requestsSha256: fileSha256(E('requests.json')), gatesSha256: fileSha256(E('gates.json')), paramsFrozenFileSha256: sha256(frozenText), paramsFrozenSha256: sha256(canonical(frozen)), paramsFrozen: frozen,
    setSize: requests.length, libs: { node: process.version }, machine: { cpu: os.cpus()[0]?.model, platform: `${os.platform()} ${os.release()}` }, startedAt: started.toISOString(),
  };
  const rec = createRecord(E('records'), { split: 'dev', decision: 'DEV', kind: 'parse', header });
  const rows = [];
  let parse = async (text) => parseRequest(text);
  if (level === 'standard') {
    const { nodeIndex, embedNode } = await import('./lib/embed-node.mjs');
    const index = await nodeIndex(JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'src', 'lang', 'exemplars.json'), 'utf8')).exemplars);
    await embedNode(['warm-up']);
    parse = (text) => matchRequest(text, { embed: embedNode, index, thresholds: MATCHER_THRESHOLDS });
  }
  for (const r of requests) {
    const t0 = performance.now();
    let result;
    try { result = await parse(r.text); } catch (e) { result = { ok: false, code: 'E_THROW', message: String(e) }; }
    const ms = performance.now() - t0;
    const row = { ...scoreParse(r, result), text: r.text, ms: Math.round(ms * 1000) / 1000, plan: result.ok ? result.plan : null, code: result.ok ? null : result.code, ...(result.trace ? { trace: result.trace } : {}) };
    rec.append(row); rows.push(row);
  }
  const summary = summariseParse(rows);
  rec.finish({ endedAt: new Date().toISOString(), rows: rows.length, summary });
  fs.mkdirSync(E('results'), { recursive: true });
  fs.writeFileSync(path.join(E('results'), rec.name.replace(/\.jsonl$/, '-summary.json')), JSON.stringify({ record: rec.name, level: header.level, ...summary }, null, 1) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ record: rec.name, ...summary }, null, 1));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(e instanceof Refusal ? `REFUSED ${e.message}` : e.stack || e); process.exit(e instanceof Refusal ? 3 : 1); });
}
