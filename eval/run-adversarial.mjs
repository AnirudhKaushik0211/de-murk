// AC-22 with the real Wide language model (M9): the 200-case adversarial and fuzz set (eval/lib/adversarial.mjs: malformed, over-long, injection-style,
// out-of-schema and fuzz requests; no evaluation request is in it) goes through lang/llm-plan.mjs with Qwen2.5-0.5B-Instruct q4f16_1 in headless Edge and no
// fallback, so every outcome is the language model's own. Pass condition: 100 % of outcomes are either a plan that passes core/schema.validateEditPlan or an
// honest refusal (an input refused before the model, or the refusal after two invalid answers); and applying any plan with lang/plan.mjs leaves every
// slider inside its range. Not a gate and not a held-out decision: no benchmark data is involved. Writes eval/results/adversarial-wide.json (never overwritten).
//   node eval/run-adversarial.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adversarialSet } from './lib/adversarial.mjs';
import { llmRequest } from '../src/lang/llm-plan.mjs';
import { validateEditPlan, identityState, getParam, PARAMS } from '../src/core/schema.mjs';
import { applyPlan } from '../src/lang/plan.mjs';
import { LLM_PROMPT_ID } from '../src/lang/llm-prompt.mjs';
import { gitHead, gitDirty } from './lib/guard.mjs';
import { REPO_ROOT } from './lib/frozen-sources.mjs';
const OUT = path.join(REPO_ROOT, 'eval', 'results', 'adversarial-wide.json');
async function main() {
  if (fs.existsSync(OUT)) throw new Error(`${OUT} exists; results are never overwritten`);
  const cases = adversarialSet();
  const { startBrowserLlm } = await import('./lib/browser-llm.mjs');
  const llm = await startBrowserLlm();
  const rows = [];
  const t0 = Date.now();
  try {
    for (let i = 0; i < cases.length; i++) {
      const text = cases[i];
      const s = Date.now();
      let r;
      try { r = await llmRequest(text, { generate: llm.generate, fallback: null, regions: true }); } catch (e) { r = { ok: false, code: 'E_THROW', message: String(e) }; }
      let outcome, valid = false, inRange = true;
      if (!r.ok) outcome = ['E_EMPTY', 'E_TOO_LONG'].includes(r.code) ? 'refused-before-model' : 'error';
      else {
        valid = validateEditPlan(r.plan).ok;
        outcome = r.trace.via === 'refusal' ? 'refusal' : r.plan.ops.length ? 'plan-with-edits' : r.plan.clarify ? 'clarification' : 'plan-without-edits';
        const st = applyPlan(identityState(), r.plan, { autoState: identityState() }).state;
        inRange = PARAMS.every((p) => { const v = getParam(st, p.id); return v >= p.min && v <= p.max; });
      }
      const ok = (outcome === 'refused-before-model') || (r.ok && valid && inRange);
      rows.push({ i, group: ['malformed', 'over-long', 'injection', 'out-of-schema', 'fuzz'][Math.floor(i / 40)], chars: text.length, outcome, ok, attempts: r.trace ? r.trace.attempts : 0, ms: Date.now() - s, plan: r.ok ? r.plan : null });
      if ((i + 1) % 20 === 0) console.error(`  ${i + 1}/200`);
    }
  } finally { await llm.close(); }
  const count = (f) => rows.filter(f).length;
  const summary = {
    cases: rows.length, pass: count((x) => x.ok) === rows.length, ok: count((x) => x.ok),
    outcomes: Object.fromEntries([...new Set(rows.map((x) => x.outcome))].map((o) => [o, count((x) => x.outcome === o)])),
    retried: count((x) => x.attempts > 1), editsOnInjection: count((x) => x.group === 'injection' && x.outcome === 'plan-with-edits'), editsOnOutOfSchema: count((x) => x.group === 'out-of-schema' && x.outcome === 'plan-with-edits'),
    offOriginRequests: llm.offOrigin(),
  };
  const res = { what: 'AC-22 with the real Wide language model (no fallback)', model: 'Qwen2.5-0.5B-Instruct q4f16_1 (WebLLM 0.2.89, headless Edge)', prompt: LLM_PROMPT_ID, browser: llm.info, codeCommit: gitHead(REPO_ROOT), codeDirty: !!gitDirty(REPO_ROOT), seconds: Math.round((Date.now() - t0) / 1000), summary, rows };
  fs.writeFileSync(OUT, JSON.stringify(res, null, 1) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(summary, null, 1));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then(() => process.exit(0)).catch((e) => { console.error(e.stack || e); process.exit(1); });
