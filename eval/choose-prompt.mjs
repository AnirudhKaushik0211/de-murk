// The prompt choice of TUNING-PROTOCOL Amendment A3 (dev only): reads the two dev parse records of the Wide level (one per prompt variant) and applies the
// pre-declared rule with the same counting as the matcher threshold choice (eval/tune-matcher.mjs tuningCounts). Writes eval/results/llm-prompt-dev.json
// (never overwritten) and prints the chosen id; setting LLM_PROMPT_ID in src/lang/llm-prompt.mjs is a separate, committed step.
//   node eval/choose-prompt.mjs <record P1> <record P2>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLines } from './lib/records.mjs';
import { tuningCounts } from './tune-matcher.mjs';
import { REPO_ROOT } from './lib/frozen-sources.mjs';
const E = (rel) => path.join(REPO_ROOT, 'eval', rel);
export const ORDER = ['P1', 'P2'];
export function choosePrompt(variants) {
  return variants.slice().sort((a, b) => a.wrongActions - b.wrongActions || a.unneededClarifications - b.unneededClarifications || b.exact - a.exact || ORDER.indexOf(a.prompt) - ORDER.indexOf(b.prompt))[0];
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const names = process.argv.slice(2);
  const variants = names.map((n) => {
    const lines = readLines(E('records/' + n));
    const h = lines[0], foot = lines[lines.length - 1];
    if (h.split !== 'dev' || !h.levelIds || h.levelIds.join() !== 'wide' || foot.type !== 'footer') throw new Error(`${n} is not a complete dev Wide parse record`);
    return { prompt: h.llm.prompt, record: n, ...tuningCounts(lines.filter((l) => l.type === 'row')) };
  });
  const chosen = choosePrompt(variants);
  const out = { split: 'dev', rule: 'fewest wrong actions, then fewest unneeded clarifications, then most exact, then P1 (Amendment A3)', variants, chosen: chosen.prompt };
  fs.writeFileSync(E('results/llm-prompt-dev.json'), JSON.stringify(out, null, 1) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(out, null, 1));
}
