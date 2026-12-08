// Parse run (eval-plan 9.3). Levels: the LITE rule phrase box (lang/rules.mjs, image processing, not AI); the STANDARD on-device matcher (AI: MiniLM
// embeddings from onnxruntime-node, eval/lib/embed-node.mjs, and lang/matcher.mjs with the frozen thresholds; M8 showed the browser gives the same plans on
// 30 of 30 dev requests); and (M9) the WIDE on-device language model (AI: Qwen2.5-0.5B-Instruct q4f16_1 through WebLLM in headless Edge, eval/lib/browser-llm.mjs,
// with lang/llm-plan.mjs deciding in Node). Wide falls back to the Standard matcher after a refusal, as in the product with every level installed.
//   node eval/run-parse.mjs --split dev [--level lite|standard|wide|all] [--prompt P1|P2]
//   node eval/run-parse.mjs --split heldout --decision HO-3b     (or HO-3c)
// "all" (and every held-out run) runs the three levels on the same requests in one record, with every level installed: the Standard and Wide levels see the
// Regions download (named subjects are region targets). A held-out run takes no other option; assertMayStart refuses unless the decision is registered and
// runnable, has no earlier held-out record, the four committed files are clean, no locked key differs from the previous held-out record (from HO-3a on the
// request keys are locked too, so HO-3b and HO-3c run against the same frozen request keys), and a completed dev parse record exists for the current
// frozen parameters. The per-request rows of a held-out record are not printed; only the script-generated summary is.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRequest } from '../src/lang/rules.mjs';
import { assertMayStart, Refusal, gitHead, gitDirty, fileSha256 } from './lib/guard.mjs';
import { createRecord } from './lib/records.mjs';
import { canonical, sha256 } from './lib/frozen.mjs';
import { buildFrozen, hashOfFiles, RULE_FILES, MATCHER_FILES, LLM_FILES, REPO_ROOT } from './lib/frozen-sources.mjs';
import { scoreParse, summariseParse } from './lib/parse-score.mjs';
import { parseGates } from './lib/summary-request.mjs';
import { matchRequest, MATCHER_THRESHOLDS } from '../src/lang/matcher.mjs';
import { llmRequest } from '../src/lang/llm-plan.mjs';
import { LLM_PROMPT_ID, PROMPT_VARIANTS } from '../src/lang/llm-prompt.mjs';
const E = (rel) => path.join(REPO_ROOT, 'eval', rel);
const LEVEL_TEXT = {
  lite: 'LITE rule phrase box (image processing, not AI)',
  standard: 'STANDARD on-device matcher (AI): Xenova/all-MiniLM-L6-v2 q8 embeddings, onnxruntime-node CPU, src/lang/matcher.mjs',
  wide: 'WIDE on-device language model (AI): Qwen2.5-0.5B-Instruct q4f16_1, WebLLM 0.2.89 on WebGPU in headless Edge, src/lang/llm-plan.mjs; fallback to the Standard matcher',
};
export async function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  for (let i = 0; i < argv.length; i += 2) if (!['--split', '--decision', '--level', '--prompt'].includes(argv[i])) throw new Refusal('UNKNOWN_ARGUMENT', `unknown argument ${argv[i]}` + ' (there is no override flag)');
  const split = get('--split');
  const heldout = split === 'heldout';
  const decision = heldout ? get('--decision') : 'DEV';
  if (heldout && (get('--level') || get('--prompt'))) throw new Error('a held-out run takes no --level or --prompt: it runs every level with the frozen prompt');
  const level = heldout ? 'all' : get('--level') || 'lite';
  if (!['lite', 'standard', 'wide', 'all'].includes(level)) throw new Error('--level lite|standard|wide|all');
  const variant = get('--prompt') || LLM_PROMPT_ID;
  if (!PROMPT_VARIANTS[variant]) throw new Error(`unknown prompt variant ${variant}`);
  const levels = level === 'all' ? ['lite', 'standard', 'wide'] : [level];
  const allInstalled = level === 'all';
  const gates = JSON.parse(fs.readFileSync(E('gates.json'), 'utf8'));
  const frozenText = fs.readFileSync(E('params-frozen.json'), 'utf8');
  const frozen = JSON.parse(frozenText);
  const regFor = heldout ? gates.decisions.find((d) => d.id === decision) : null;
  if (regFor && regFor.runner && regFor.runner !== 'eval/run-parse.mjs') throw new Refusal('WRONG_RUNNER', ` is run by ${regFor.runner}`);
  assertMayStart({ split, decision, kind: 'parse', recordsDir: E('records'), gates, frozen, repoRoot: REPO_ROOT });
  if (heldout && gitDirty(REPO_ROOT)) throw new Refusal('DIRTY_TREE', 'the working tree has uncommitted changes; a held-out record must name an exact code commit');
  const fresh = buildFrozen();
  const stale = Object.keys(fresh.keys).filter((k) => canonical(fresh.keys[k].value) !== canonical(frozen.keys[k]?.value));
  if (stale.length) throw new Refusal('PARAMS_STALE', `params-frozen.json does not match the code and sources (${stale.join(', ')})`);
  const requests = JSON.parse(fs.readFileSync(E('requests.json'), 'utf8')).requests.filter((r) => r.split === split);
  // the models: MiniLM in Node for Standard (and for Wide's fallback); the language model in headless Edge for Wide
  let index = null, embedNode = null, llm = null;
  if (levels.includes('standard') || levels.includes('wide')) {
    const en = await import('./lib/embed-node.mjs');
    embedNode = en.embedNode;
    index = await en.nodeIndex(JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'src', 'lang', 'exemplars.json'), 'utf8')).exemplars);
    await embedNode(['warm-up']);
  }
  const regions = allInstalled;
  const standard = (text) => matchRequest(text, { embed: embedNode, index, thresholds: MATCHER_THRESHOLDS, regions });
  if (levels.includes('wide')) llm = await (await import('./lib/browser-llm.mjs')).startBrowserLlm();
  const started = new Date();
  const header = {
    levels: levels.map((l) => LEVEL_TEXT[l]), levelIds: levels, everyLevelInstalled: allInstalled, regionsInstalled: regions, matcherThresholds: levels.some((l) => l !== 'lite') ? MATCHER_THRESHOLDS : null,
    llm: llm ? { ...llm.info, prompt: variant, promptIsFrozen: variant === LLM_PROMPT_ID, promptSha256: sha256(PROMPT_VARIANTS[variant]) } : null,
    rulesSourceSha256: hashOfFiles(RULE_FILES), matcherSourceSha256: hashOfFiles(MATCHER_FILES), llmSourceSha256: hashOfFiles(LLM_FILES), codeCommit: gitHead(REPO_ROOT), codeDirty: !!gitDirty(REPO_ROOT),
    requestsSha256: fileSha256(E('requests.json')), gatesSha256: fileSha256(E('gates.json')), paramsFrozenFileSha256: sha256(frozenText), paramsFrozenSha256: sha256(canonical(frozen)), paramsFrozen: frozen,
    setSize: requests.length, libs: { node: process.version }, machine: { cpu: os.cpus()[0]?.model, platform: `${os.platform()} ${os.release()}` }, startedAt: started.toISOString(),
  };
  const rec = createRecord(E('records'), { split, decision, kind: 'parse', header });
  const byLevel = Object.fromEntries(levels.map((l) => [l, []]));
  try {
    for (const lv of levels) {
      const parse = lv === 'lite' ? async (t) => parseRequest(t)
        : lv === 'standard' ? standard
        : (t) => llmRequest(t, { generate: llm.generate, fallback: standard, regions, maskLabels: [], variant });
      for (const r of requests) {
        const t0 = performance.now();
        let result;
        try { result = await parse(r.text); } catch (e) { result = { ok: false, code: 'E_THROW', message: String(e) }; }
        const ms = performance.now() - t0;
        const row = { level: lv, ...scoreParse(r, result), ms: Math.round(ms * 1000) / 1000, plan: result.ok ? result.plan : null, code: result.ok ? null : result.code, ...(result.trace ? { trace: result.trace } : {}) };
        if (!heldout) row.text = r.text;
        rec.append(row); byLevel[lv].push(row);
        if (lv === 'wide') console.error(`  wide ${byLevel.wide.length}/${requests.length}`);
      }
    }
    const summary = { levels: Object.fromEntries(levels.map((l) => [l, summariseParse(byLevel[l])])) };
    if (levels.length === 3) { const g = parseGates(byLevel, gates); summary.G4 = g.G4; summary.G5 = g.G5; }
    if (byLevel.wide) {
      const w = byLevel.wide;
      const via = (v) => w.filter((x) => x.trace && x.trace.via === v).length;
      const ms = w.map((x) => x.ms).sort((a, b) => a - b);
      summary.wideDiagnostics = { viaLlm: via('llm'), viaFallback: via('fallback'), refusals: via('refusal'), retried: w.filter((x) => x.trace && x.trace.attempts > 1).length, p50Ms: ms[Math.floor(ms.length / 2)], p95Ms: ms[Math.min(ms.length - 1, Math.floor(ms.length * 0.95))], offOriginRequests: llm.offOrigin() };
    }
    rec.finish({ endedAt: new Date().toISOString(), rows: levels.length * requests.length, summary });
    fs.mkdirSync(E('results'), { recursive: true });
    fs.writeFileSync(path.join(E('results'), rec.name.replace(/\.jsonl$/, '-summary.json')), JSON.stringify({ record: rec.name, decision, split, levels: header.levels, prompt: llm ? variant : null, ...summary }, null, 1) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ record: rec.name, ...summary }, null, 1));
  } catch (e) { rec.abort(); throw e; } finally { if (llm) await llm.close(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(() => process.exit(0)).catch((e) => { console.error(e instanceof Refusal ? `REFUSED ${e.message}` : e.stack || e); process.exit(e instanceof Refusal ? 3 : 1); });
}
