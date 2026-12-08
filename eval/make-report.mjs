// Generates docs/EVAL-REPORT.md, eval/published/summary.json and the results section of README.md from the records (eval-plan 9.7).
// Everything quoted is read from record footers and result files; nothing is typed in by hand. Wording of null results is taken from gates.json.
//   node eval/make-report.mjs [--readme]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listRecords, readHeader, readLines, sha256File } from './lib/records.mjs';
import { REPO_ROOT } from './lib/frozen-sources.mjs';
const E = (rel) => path.join(REPO_ROOT, 'eval', rel);
const f = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : 'n/a');
const pct = (x, d = 1) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)} %` : 'n/a');
const footerOf = (rec) => { const l = readLines(rec.file); const last = l[l.length - 1]; return last.type === 'footer' ? last : null; };
export function collect() {
  const dir = E('records');
  const recs = listRecords(dir).map((r) => ({ ...r, header: readHeader(r.file), footer: footerOf(r), sha256: sha256File(r.file) }));
  const gates = JSON.parse(fs.readFileSync(E('gates.json'), 'utf8'));
  const frozen = JSON.parse(fs.readFileSync(E('params-frozen.json'), 'utf8'));
  const tuningPath = E('results/tuning-dev.json');
  const tuning = fs.existsSync(tuningPath) ? JSON.parse(fs.readFileSync(tuningPath, 'utf8')) : null;
  const guardPath = E('results/tuning-guard.json');
  const guard = fs.existsSync(guardPath) ? JSON.parse(fs.readFileSync(guardPath, 'utf8')) : null;
  const ho1 = recs.find((r) => r.split === 'heldout' && r.decision === 'HO-1' && r.kind === 'images') || null;
  const full = (r) => r.kind === 'images' && r.split === 'dev' && r.footer && !r.header.limit;
  const devFull = recs.filter(full);
  const devFinal = ho1 ? devFull.filter((r) => r.header.paramsFrozenSha256 === ho1.header.paramsFrozenSha256).pop() || null : devFull[devFull.length - 1] || null;
  const parses = recs.filter((r) => r.kind === 'parse' && r.split === 'dev' && r.footer);
  const parseDev = parses.filter((r) => !r.header.levelIds && /^LITE/.test(r.header.level || 'LITE')).pop() || null;
  const parseStd = parses.filter((r) => !r.header.levelIds && /^STANDARD/.test(r.header.level || '')).pop() || null;
  // M9: request decisions (HO-3a, HO-3b, HO-3c), their dev runs, the prompt comparison and the AC-22 run with the real model
  const heldBy = (id) => recs.find((r) => r.split === 'heldout' && r.decision === id) || null;
  const ho3 = { a: heldBy('HO-3a'), b: heldBy('HO-3b'), c: heldBy('HO-3c') };
  const wideDev = parses.filter((r) => r.header.levelIds && r.header.levelIds.length === 1 && r.header.levelIds[0] === 'wide');
  const allDev = parses.filter((r) => r.header.levelIds && r.header.levelIds.length === 3).pop() || null;
  const goldDev = recs.filter((r) => r.split === 'dev' && r.kind === 'images' && r.footer && /^A5/.test(r.header.arm || '') && !r.header.limit).pop() || null;
  // M8: HO-2 (depth), the dev run with arm A4, the depth parity check, AC-10b and the matcher threshold choice
  const ho2 = recs.find((r) => r.split === 'heldout' && r.decision === 'HO-2' && r.kind === 'images') || null;
  const devDepth = devFull.filter((r) => (r.header.arms || []).includes('A4')).pop() || null;
  const json = (rel) => (fs.existsSync(E(rel)) ? JSON.parse(fs.readFileSync(E(rel), 'utf8')) : null);
  const matcherTuning = fs.readdirSync(E('results')).filter((n) => /^matcher-tuning-dev(-\d+)?\.json$/.test(n)).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map((n) => ({ name: n, ...json('results/' + n) }));
  return { recs, gates, frozen, tuning, guard, ho1, devFull, devFinal, parseDev, parseStd, ho2, devDepth, depthParity: json('results/depth-parity-dev.json'), ac10b: json('results/ac10b-synthetic.json'), matcherTuning, ho3, wideDev, allDev, goldDev, adversarial: json('results/adversarial-wide.json'), promptChoice: json('results/llm-prompt-dev.json') };
}
function armTable(summary, arms) {
  const names = { A0: 'A0 no-op', A1: 'A1 generic auto-enhance', A2: 'A2 gray-world (product white-balance step)', A3: 'A3 Lite auto-correct', A9: 'A9 oracle (sees the reference; five-parameter subset)' };
  const rows = ['| Arm | dE00 mean | dE00 median (95 % bootstrap interval) | PSNR mean (dB) | SSIM mean | UCIQE mean | UIQM mean | clipped share |', '|---|---|---|---|---|---|---|---|'];
  for (const a of arms) {
    const s = summary.arms[a];
    rows.push(`| ${names[a]} | ${f(s.de00.mean)} | ${f(s.de00.median)} (${f(s.de00.medianCi.lo)} to ${f(s.de00.medianCi.hi)}) | ${f(s.psnr.mean)} | ${f(s.ssim.mean, 3)} | ${f(s.uciqe.mean)} | ${f(s.uiqm.mean, 3)} | ${pct(s.clip.mean, 2)} |`);
  }
  return rows.join('\n');
}
function g1Block(s, gates, label) {
  const g = gates.gates.find((x) => x.id === 'G1').pass;
  const c = s.G1.conditions;
  const yn = (b) => (b ? 'met' : 'not met');
  return [
    `| G1 condition (${label}) | Pre-registered threshold | Measured | Result |`, '|---|---|---|---|',
    `| Median dE00 improvement of A3 over A1 | at least ${g.medianDe00ImprovementAtLeast} | ${f(s.G1.medianImprovement, 3)} (mean ${f(s.G1.meanImprovement, 3)}) | ${yn(c.medianImprovement)} |`,
    `| Bootstrap 95 % interval of that median excludes 0 | lower bound above 0 | ${f(s.G1.ci.lo, 3)} to ${f(s.G1.ci.hi, 3)} | ${yn(c.intervalExcludesZero)} |`,
    `| Win rate of A3 over A1 | at least ${pct(g.winRateAtLeast, 0)} | ${pct(s.G1.winRate)} (n = ${s.G1.n}, ties ${s.G1.ties}) | ${yn(c.winRate)} |`,
    `| Median PSNR of A3 minus A1 | not below -${g.medianPsnrNotWorseByMoreThanDb} dB | ${f(s.G1.medianPsnrDifference, 3)} dB | ${yn(c.psnr)} |`,
    '', `Wilcoxon signed-rank on the paired dE00 differences (transparency only, no gate depends on it): n = ${s.G1.wilcoxon.n}, W+ = ${f(s.G1.wilcoxon.wPlus, 1)}, W- = ${f(s.G1.wilcoxon.wMinus, 1)}, two-sided p = ${s.G1.wilcoxon.p.toExponential(2)} (${s.G1.wilcoxon.method}).`,
  ].join('\n');
}
export function render(d) {
  const { gates, frozen, tuning, guard, ho1, devFinal, parseDev, recs } = d;
  const out = [];
  const P = (...x) => out.push(...x);
  P('# Evaluation report (M7: Lite versus baselines; M8: depth and the Standard matcher)', '',
    'Generated by `node eval/make-report.mjs` from the records in `eval/records/`. Every number below is read from a record or result file. UIEB references are "best existing output among 12 methods, chosen by 50 volunteers", not ground truth, and every comparison here is closeness to those references. Nothing here is a claim about real users.', '');
  P('## What was run', '',
    'The protocol is the one pre-registered in `.agents/tasks/underwater-enhancer/eval-plan.md` and committed in `eval/gates.json`, `eval/split.json`, `eval/requests.json` and `eval/params-frozen.json` before any image was processed. Images are split by SHA-256 of the identifier (buckets 0 to 2 dev, 3 to 9 held-out). Dev runs may be repeated and tuning happens only on dev. The held-out run of each decision happens once. The run used the Node pipeline (`src/pipeline`), the same modules the product uses, with images decoded by `pngjs` and `jpeg-js`.', '');
  if (!ho1 || !ho1.footer) { P('Held-out run HO-1: **not run yet**.', ''); }
  const s = ho1 && ho1.footer ? ho1.footer.summary : null;
  if (s) {
    P('## Held-out result HO-1 (one run)', '', `Record \`${ho1.name}\` (SHA-256 \`${ho1.sha256}\`), code commit \`${ho1.header.codeCommit}\`, ${s.n} held-out images, started ${ho1.header.startedAt}, ${ho1.footer.durationSec} s on ${ho1.header.machine.cpu} (${ho1.header.machine.logicalCores} logical cores, ${ho1.header.workers} workers).`, '',
      armTable(s, ho1.header.arms), '',
      'dE00 is CIEDE2000 against the reference (lower is better). PSNR and SSIM are higher-is-better closeness to the reference. UCIQE and UIQM are no-reference scores of our own port (not cross-validated); they are shown only for Q7. The PSNR cap (100 dB for identical images) was reached on ' + Object.entries(s.arms).map(([a, v]) => `${a}: ${v.psnrIdenticalImages}`).join(', ') + ' images.', '',
      '### G1 (Q1): does underwater-specific correction (Lite, A3) beat a generic auto-enhance (A1)?', '', g1Block(s, gates, 'held-out'), '',
      `**G1 result: ${s.G1.pass ? 'PASS' : 'FAIL'}.** ${s.G1.wording}`, '');
    if (!s.G1.pass) P('This is the pre-registered honest-null wording. The product still ships as a transparent tool, but no description of it may say that its auto-correction beats a generic auto-enhance on UIEB.', '');
    const pr = Object.entries(s.paired).map(([k, v]) => `| ${k.replace('_vs_', ' versus ')} | ${f(v.medianImprovement, 3)} | ${f(v.ci.lo, 3)} to ${f(v.ci.hi, 3)} | ${pct(v.winRate)} |`);
    P('Other paired comparisons (descriptive, not gates). Improvement = second arm dE00 minus first arm dE00, positive means the first arm is closer to the reference:', '', '| Pair | Median improvement (dE00) | 95 % interval | Win rate of the first arm |', '|---|---|---|---|', ...pr, '');
    if (s.G6) P('### G6 (Q6): headroom, descriptive, no pass mark', '', `Fraction of the headroom between no-op (A0) and the oracle (A9) closed by A3: ${pct(s.G6.fractionClosedByMeans)} by means (mean dE00 ${f(s.G6.deMeanA0)} to ${f(s.G6.deMeanA3)} against oracle ${f(s.G6.deMeanA9)}), ${pct(s.G6.fractionClosedByMedians)} by medians. ${s.G6.note} The oracle optimises only five parameters (red recovery, white-balance strength, dehaze, exposure, saturation) at 256 px on the same mean dE00 objective; it is not an achievable result.`, '');
    P('### G7 (Q7): do the no-reference metrics agree with the reference-based ordering? descriptive, no pass mark', '',
      `Arms A0 to A3 by mean dE00: ${s.G7.meanDe00.map((v, i) => `${s.G7.arms[i]} ${f(v)}`).join(', ')}. By mean UCIQE: ${s.G7.meanUciqe.map((v, i) => `${s.G7.arms[i]} ${f(v)}`).join(', ')}. By mean UIQM: ${s.G7.meanUiqm.map((v, i) => `${s.G7.arms[i]} ${f(v, 3)}`).join(', ')}.`, '',
      `Kendall tau-b between the arm ordering by dE00 (closer is better) and by UCIQE: ${f(s.G7.kendallTauUciqe, 2)}; by UIQM: ${f(s.G7.kendallTauUiqm, 2)} (4 arms, coarse). Share of images where the no-op (A0) scores above Lite (A3): UCIQE ${pct(s.G7.shareA0AboveA3.uciqe)}, UIQM ${pct(s.G7.shareA0AboveA3.uiqm)}, either ${pct(s.G7.shareA0AboveA3.either)}.`, '');
    if (s.challenge) P('### Challenging set (60 images, no reference, descriptive only, excluded from every gate)', '', '| Arm | UCIQE mean | UIQM mean | clipped share |', '|---|---|---|---|', ...Object.entries(s.challenge.arms).map(([a, v]) => `| ${a} | ${f(v.uciqe.mean)} | ${f(v.uiqm.mean, 3)} | ${pct(v.clip.mean, 2)} |`), '');
  }
  if (devFinal) {
    const ds = devFinal.footer.summary;
    P('## Development split, final frozen parameters', '', `Record \`${devFinal.name}\`, ${ds.n} dev images. Dev numbers are used for tuning, so they are optimistic and are not evidence for any claim.`, '', armTable(ds, devFinal.header.arms), '', g1Block(ds, gates, 'dev, informational'), '');
  }
  if (tuning) {
    P('## Tuning on the development split only', '', `Procedure: \`eval/TUNING-PROTOCOL.md\` (declared before the first dev run). Objective: median over ${tuning.images} dev images of dE00(A3, reference) at up to 512 px. Start ${tuning.startScore.toFixed(4)}, final ${tuning.finalScore.toFixed(4)}.`, '',
      '| Constant | Start | Final | Candidates (objective) |', '|---|---|---|---|',
      ...tuning.steps.map((st) => `| ${st.key} | ${st.before} | ${st.chosen} | ${st.candidates.map((c) => `${c.value}: ${c.score.toFixed(3)}`).join('; ')} |`), '');
    P(`Unconstrained winners of the grid search: ${Object.entries(tuning.final).map(([k, v]) => `${k} = ${v}`).join(', ')} (dev objective ${tuning.finalScore.toFixed(4)}). Several winners sit at the edge of their grid, so the dev optimum may lie beyond the declared grids; the grids were not extended.`, '');
    if (guard) {
      P('Those values broke the repository\'s synthetic acceptance tests (AC-07), so the walk-back rule of Amendment A1 of the protocol was applied (nothing was edited in the tests):', '', '| Step | wbStrength | hazeGain | Synthetic tests | Dev objective |', '|---|---|---|---|---|', ...guard.steps.map((st, i) => `| ${i} | ${st.config.wbStrength} | ${st.config.hazeGain} | ${st.syntheticTestsPass ? 'pass' : 'fail'} | ${st.devObjective.toFixed(4)} |`), '',
        `Shipped and frozen Auto-correct constants: ${Object.entries(guard.final).map(([k, v]) => `${k} = ${v}`).join(', ')}. The dehaze gain therefore stays at its M3 value although the dev objective preferred more dehazing on real photos; the synthetic charts have no open-water background and reject it. This is a limit of the synthetic tests, not a finding about dehazing.`, '');
    }
  }
  if (parseDev) {
    const ps = parseDev.footer.summary;
    P('## Lite rule phrase box, dev parse run (30 dev requests; not AI)', '', `Record \`${parseDev.name}\`. This is the M7 dev run of the rules alone; the held-out parse results of every level are in the M9 section below. Proportions are k of n with Wilson 95 % intervals. With 4 to 8 requests per tier these intervals are wide and no tier has a pass mark.`, '',
      '| Group | Exact or no-edit | Wilson 95 % |', '|---|---|---|', ...Object.entries(ps.pooled).map(([k, v]) => `| ${k} | ${v.k} of ${v.n} | ${pct(v.lo, 0)} to ${pct(v.hi, 0)} |`),
      ...Object.entries(ps.tiers).map(([t, v]) => { const e = v.exact; return `| Tier ${t} exact | ${e.k} of ${e.n} | ${pct(e.lo, 0)} to ${pct(e.hi, 0)} |`; }), '');
  }
  m8Sections(P, d);
  m9Sections(P, d);
  const pending = ['a', 'b', 'c'].filter((k) => !(d.ho3[k] && d.ho3[k].footer)).map((k) => `HO-3${k}`);
  P('## Not run yet', '', (pending.length ? `${pending.join(', ')} ${pending.length === 1 ? 'has' : 'have'} no held-out record. ` : '') + 'Arms A6 to A8 as image arms (the parsed plans applied to the images) are not part of any gate and were not run; the parse quality of each level is reported above. The 24 hand-annotated mask spot checks of eval-plan 8 (IoU of the water heuristic and of the text-prompted masks) need owner annotation and have not been made. The CLIPSeg-mask variant of the gold arm (eval-plan 5.3) was not recorded (TUNING-PROTOCOL Amendment A3).', '');
  P('## Limits and caveats', '',
    '- The references are the best of 12 existing methods\' outputs (mostly dive+ and a fusion method), so reference-based metrics reward resemblance to those methods\' look. No arm can be called "accurate" against them.',
    '- One dataset, one machine, one implementation. UIEB images are small (median 664 x 480; the largest is 3.2 MP), so nothing here tests 12 MP or 24 MP photos.',
    '- UCIQE and UIQM are own ports of the pinned code, not cross-validated because Python was not available; they follow the plan text where it differs from the code (`eval/metrics/UCIQE-UIQM-NOTES.md`).',
    '- A9 (oracle) sees the reference and covers five parameters only; it is context for Q6, not a target. It can be worse than another arm on a single image.',
    '- The Auto-correct constants were fitted on the dev split and then constrained by the synthetic tests (see the tuning section). Held-out numbers are the honest ones.',
    '- The five-parameter oracle (A9) cannot reproduce the generic stretch (A1), which stretches each colour channel separately (no parameter of the oracle does that) and clips more values than Lite does (see the clipped-share column). A1 can therefore be as close to the references as the oracle or closer, and the A9 numbers are not a ceiling for any method.',
    '- The rule phrase box was written in M6, before the request set was measured, and the plan\'s example phrases were part of its design material; its dev numbers may be optimistic for phrasing it was built around. Its held-out parse result is in the M9 section (HO-3b).',
    '- Dev record 0004 was started with an untracked parse record in the working tree, so its header says codeDirty; the code was the committed tree. The held-out record 0005 was run on a clean tree.',
    '- Decoding is by `pngjs` and `jpeg-js`; four files named `.png` are JPEG data (decoded by magic bytes). The full browser-versus-Node pipeline parity test (AC-30) is not done; M8 checked the depth model output (Spearman, above) and the matcher plans only.',
    '- Arm A4 is benchmarked with the uint8 depth file on onnxruntime-node (CPU); the product runs the same file on ONNX Runtime Web (WASM). No claim is made about any other variant.',
    '- The request set has 60 requests, no real-user data, and the Lite parse result is a dev result only.', '');
  P('## Records', '', 'Chain of record files (each header stores the SHA-256 of the previous file; `node scripts/verify-records.mjs` re-checks it).', '', '| Record | Split | Decision | Rows | SHA-256 |', '|---|---|---|---|---|', ...recs.map((r) => `| ${r.name} | ${r.split} | ${r.decision} | ${r.footer ? r.footer.rows : 'incomplete'} | \`${r.sha256.slice(0, 16)}...\` |`), '');
  const hash = frozen.keys;
  P('## Frozen parameters', '', `\`eval/params-frozen.json\` has ${Object.keys(hash).length} keys, each with an owner (core, A4 or request). The held-out record stores a full copy and its hash (\`${ho1 ? ho1.header.paramsFrozenSha256 : 'not run yet'}\`). Core keys are locked from HO-1 on.`, '');
  return out.join('\n');
}
function m8Sections(P, d) {
  const { ho2, devDepth, depthParity, ac10b, parseStd, parseDev, matcherTuning, gates, recs } = d;
  const g2 = gates.gates.find((x) => x.id === 'G2');
  const yn = (b) => (b ? 'met' : 'not met');
  const g2Rows = (G, label) => [`| G2 condition (${label}) | Pre-registered threshold | Measured | Result |`, '|---|---|---|---|',
    `| Median dE00 improvement of A4 over A3 | at least ${g2.pass.medianDe00ImprovementAtLeast} | ${f(G.medianImprovement, 3)} (mean ${f(G.meanImprovement, 4)}) | ${yn(G.conditions.medianImprovement)} |`,
    `| Bootstrap 95 % interval of that median excludes 0 | lower bound above 0 | ${f(G.ci.lo, 3)} to ${f(G.ci.hi, 3)} | ${yn(G.conditions.intervalExcludesZero)} |`,
    `| Share of images where A4 is worse than A3 by more than 3 dE00 | at most ${pct(g2.pass.shareWorseByMoreThan3De00AtMost, 0)} | ${pct(G.shareWorseByMoreThan3)} | ${yn(G.conditions.shareWorseBy3)} |`,
    '', `Depth was used (the guard of design 7.2 step 5 accepted the depth map) on ${G.depthUsed.k} of ${G.depthUsed.n} images (${pct(G.depthUsed.share)}); on the others A4 is the A3 render exactly, so ${G.ties} of ${G.n} pairs are ties. Win rate of A4 over A3: ${pct(G.winRate)}. Wilcoxon signed-rank (transparency only): n = ${G.wilcoxon.n}, W+ = ${f(G.wilcoxon.wPlus, 1)}, W- = ${f(G.wilcoxon.wMinus, 1)}, p = ${G.wilcoxon.p.toExponential(2)} (${G.wilcoxon.method}).`].join('\n');
  if (ho2 && ho2.footer) {
    const s = ho2.footer.summary;
    const h = ho2.header;
    P('## Held-out result HO-2 (one run): does depth help? (M8)', '', `Record \`${ho2.name}\` (SHA-256 \`${ho2.sha256}\`), code commit \`${h.codeCommit}\`, ${s.n} held-out images, ${ho2.footer.durationSec} s (depth maps ${ho2.footer.depthSeconds} s). Arm A3 was not recomputed: its rows were copied from \`${h.readsFrom.record}\` (SHA-256 \`${h.readsFrom.recordSha256.slice(0, 16)}...\`). Only A4 was computed: the A3 state with the depth path of design 7.2, depth from onnx-community/depth-anything-v2-small \`onnx/model_uint8.onnx\` (SHA-256 \`${h.depth.modelSha256.slice(0, 16)}...\`) on onnxruntime-node ${h.depth.onnxruntimeNode} through transformers.js ${h.depth.transformers}. Locked owners at the start: ${h.lockedOwnersAtStart.join(', ')}; the A4 keys are locked from now on.`, '',
      '| Arm | dE00 mean | dE00 median (95 % interval) |', '|---|---|---|', ...['A3', 'A4'].map((a) => `| ${a} | ${f(s.arms[a].de00.mean, 3)} | ${f(s.arms[a].de00.median, 3)} (${f(s.arms[a].de00.medianCi.lo, 3)} to ${f(s.arms[a].de00.medianCi.hi, 3)}) |`), '',
      '### G2 (Q2): does monocular depth improve the colour correction?', '', g2Rows(s.G2, 'held-out'), '',
      `**G2 result: ${s.G2.pass ? 'PASS' : 'FAIL'}.** ${s.G2.wording}`, '');
    if (!s.G2.pass) P('This is the pre-registered honest-null wording. Consequence registered in eval-plan 7: depth stays an optional, labelled switch in Standard (off by default), and the Models panel states this result next to the depth download (decision note M8-06 in `docs/DECISIONS.md`).', '');
    if (ac10b) P(`Attribution check registered next to G2 (AC-10b, synthetic): with the true relative distance the transform recovers the red-to-green fade ratio within 10 % on ${ac10b.exact.within} of ${ac10b.exact.n} cases (required ${ac10b.exact.required}); with a simulated model output (inverse depth with random scale and shift, 2 % noise) within 25 % on ${ac10b.simulated.within} of ${ac10b.simulated.n} (required ${ac10b.simulated.required}). The transform works on scenes that follow its model, so the null is about the depth maps on these photos and the small dehaze strength, not about the arithmetic.`, '');
    P('Why the effect is so small, stated plainly: A4 blends the depth-aided haze removal by the A3 dehaze strength, which the frozen core constant `core.auto.hazeGain` = 0.1 keeps at most about 0.07; and the guard rejected the depth fit on most UIEB photos (the darkest value per 16 px patch did not grow with the model\'s distance in every colour channel, or the fit explained too little). The A4 constants were not tuned (TUNING-PROTOCOL Amendment A2). Any later change is exploratory, dev only, and needs a newly registered decision id; HO-2 stays as it is.', '');
    if (s.challenge) P('Challenging set (60 images, no reference, descriptive): ' + ['A3', 'A4'].map((a) => `${a} mean UCIQE ${f(s.challenge.arms[a].uciqe.mean)}, mean UIQM ${f(s.challenge.arms[a].uiqm.mean, 3)}`).join('; ') + '.', '');
  }
  if (devDepth) {
    const s = devDepth.footer.summary;
    const a3dev = readLines(devDepth.file).filter((l) => l.type === 'row' && !l.set);
    const m7 = recs.filter((r) => r.split === 'dev' && r.kind === 'images' && r.footer && r.name < devDepth.name && (r.header.arms || []).includes('A3') && !r.header.limit).pop();
    let same = null;
    if (m7) { const old = new Map(readLines(m7.file).filter((l) => l.type === 'row' && !l.set).map((l) => [l.id, JSON.stringify(l.arms.A3)])); same = a3dev.filter((l) => old.get(l.id) === JSON.stringify(l.arms.A3)).length; }
    P('## Development split, arm A4 (M8, dev only)', '', `Record \`${devDepth.name}\`, ${s.n} dev images, arms A3 and A4. Dev numbers are not evidence for any claim.` + (m7 ? ` The A3 rows equal those of \`${m7.name}\` on ${same} of ${a3dev.length} images, so the M8 changes did not alter the A3 render path.` : ''), '', g2Rows(s.G2, 'dev, informational'), '');
  }
  if (depthParity) P('## Depth parity, browser product path versus Node evaluation path (M8)', '', `eval-plan 9.4 requires Spearman at least 0.99 between the depth maps of the browser worker (ONNX Runtime Web WASM, the shipped \`src/ai/worker-vision.mjs\`) and the Node path, on ${depthParity.n} dev images, with identical decoded RGBA and the same input tensor code. Result: ${depthParity.pass ? 'pass' : 'fail'}, Spearman min ${f(depthParity.minSpearman, 4)}, mean ${f(depthParity.meanSpearman, 4)}; the depth guard made the same decision in both paths on ${depthParity.fitDecisionAgreement} of ${depthParity.n} images (\`eval/results/depth-parity-dev.json\`). The text-prompted mask parity (IoU at least 0.95) belongs to the request arms of M9 and was not measured.`, '');
  if (parseStd) {
    const ps = parseStd.footer.summary, pl = parseDev ? parseDev.footer.summary : null;
    P('## Standard matcher (on-device AI), dev parse run (M8, dev only)', '', `Record \`${parseStd.name}\` (${parseStd.header.level}), thresholds ${Object.entries(parseStd.header.matcherThresholds).map(([k, v]) => `${k} ${v}`).join(', ')}. The held-out parse results are in the M9 section below. Side by side with the Lite rule phrase box (\`${parseDev ? parseDev.name : 'n/a'}\`); differences below 3 requests on a pooled group are not distinguishable (eval-plan 5.1).`, '',
      '| Group | Standard matcher | Lite rules |', '|---|---|---|', ...Object.entries(ps.pooled).map(([k, v]) => `| ${k} | ${v.k} of ${v.n} (${pct(v.lo, 0)} to ${pct(v.hi, 0)}) | ${pl ? `${pl.pooled[k].k} of ${pl.pooled[k].n}` : 'n/a'} |`),
      ...Object.entries(ps.tiers).map(([t, v]) => `| Tier ${t} exact | ${v.exact.k} of ${v.exact.n} | ${pl ? `${pl.tiers[t].exact.k} of ${pl.tiers[t].exact.n}` : 'n/a'} |`), '');
    for (const mt of matcherTuning) P(`Threshold choice \`${mt.name}\` (dev only, 27 combinations; rule: ${mt.rule}): chosen ${Object.entries(mt.chosen).map(([k, v]) => `${k} ${v}`).join(', ')} with ${mt.chosenCounts.wrongActions} wrong actions, ${mt.chosenCounts.unneededClarifications} unneeded clarifications and ${mt.chosenCounts.exact} exact parses of 30.` + (mt.reason ? ` Repeated run (reason as recorded: "${mt.reason}"; the full reason is docs/DECISIONS.md M8-05: embeddings are now computed one text per call).` : ''), '');
    P('Only 9 dev requests are non-actionable, so the thresholds are weakly identified. In the browser the matcher gave the same plan as this Node run on all 30 dev requests (`docs/verification/m8-smoke-edge.json`).', '');
  }
}
const kn = (v) => `${v.k} of ${v.n} (${pct(v.lo, 0)} to ${pct(v.hi, 0)})`;
function levelTable(levels) {
  const ids = Object.keys(levels);
  const name = { lite: 'Lite rules (not AI)', standard: 'Standard matcher', wide: 'Wide language model' };
  const rows = [`| Group | ${ids.map((l) => name[l]).join(' | ')} |`, `|---|${ids.map(() => '---').join('|')}|`];
  for (const k of Object.keys(levels[ids[0]].pooled)) rows.push(`| ${k} | ${ids.map((l) => kn(levels[l].pooled[k])).join(' | ')} |`);
  for (const t of ['A', 'B', 'C', 'D', 'E']) rows.push(`| Tier ${t} exact | ${ids.map((l) => `${levels[l].tiers[t].exact.k} of ${levels[l].tiers[t].exact.n}`).join(' | ')} |`);
  return rows.join('\n');
}
function g4Block(G4) { return ['| G4 sub-condition | Measured | Result |', '|---|---|---|', `| (i) Standard minus rules, exact on A+B (n = ${G4.i.n}), at least 3 | ${G4.i.standardAB} minus ${G4.i.liteAB} = ${G4.i.diff} | ${G4.i.pass ? 'met' : 'not met'} |`, ...Object.entries(G4.ii).map(([l, v]) => `| (ii) ${l}: no edit executed on D+E, at least 8 of 9 | ${v.k} of ${v.n} | ${v.pass ? 'met' : 'not met'} |`), ...Object.entries(G4.iii).map(([l, v]) => `| (iii) ${l}: wrong actions on A+B+C, at most 2 of 21 | ${v.k} of ${v.n} | ${v.pass ? 'met' : 'not met'} |`)].join('\n'); }
function m9Sections(P, d) {
  const { ho3, wideDev, allDev, goldDev, adversarial, promptChoice, gates } = d;
  const g3 = gates.gates.find((x) => x.id === 'G3');
  const g3Table = (G) => ['| Request | Tier | Tag | Images | Median dE00 improvement of A5 over A3 (95 % interval) | Win rate | Group passes |', '|---|---|---|---|---|---|---|',
    ...G.groups.map((x) => (x.n ? `| ${x.request} | ${x.tier} | ${x.tag} | ${x.n} | ${f(x.medianImprovement, 3)} (${f(x.ci.lo, 3)} to ${f(x.ci.hi, 3)}) | ${pct(x.winRate)} | ${x.pass ? 'yes' : 'no'}${x.waterMaskFound !== undefined ? ` (water mask found on ${x.waterMaskFound})` : ''} |` : `| ${x.request} | | | 0 | n/a | n/a | no |`))].join('\n');
  P('## Request decisions (M9): does the edit help, and how well does each level read requests?', '', `Pre-registered in \`eval/gates.json\`: G3 (HO-3a) needs a median dE00 improvement of the gold plan (A5) over Lite auto-correct (A3) of at least ${g3.pass.perRequestGroupMedianDe00ImprovementAtLeast}, with a bootstrap interval above 0, in at least half of the image-tagged actionable held-out request groups (a group is one request on the held-out images that carry its tag). G4 (HO-3b) and G5 (HO-3c) are the parse gates over the pooled held-out groups (A+B 15, A+B+C 21, D+E 9, B+C 14). The request keys were frozen once, before HO-3a (TUNING-PROTOCOL Amendment A3), and HO-3b and HO-3c ran on the same frozen file. Wide results apply to the f16 build only (Qwen2.5-0.5B-Instruct q4f16_1 on WebGPU in headless Edge); the f32 build is claimed only as "produced schema-valid output on the dev requests" (M0).`, '');
  const a = ho3.a && ho3.a.footer ? ho3.a : null;
  if (a) {
    const G = a.footer.summary.G3;
    P('### Held-out result HO-3a (one run): G3, the value of the intended edit', '', `Record \`${a.name}\` (SHA-256 \`${a.sha256}\`), code commit \`${a.header.codeCommit}\`, ${a.footer.summary.images} held-out images, ${a.footer.summary.pairs} image and request pairs, ${a.footer.durationSec} s. A3 was not recomputed: its dE00 comes from \`${a.header.readsFrom.record}\`. Region parts use the Lite water heuristic, accepted unchanged ("proposed mask accepted unchanged", eval-plan 5.3).`, '', g3Table(G), '',
      `**G3 result: ${G.pass ? 'PASS' : 'FAIL'}.** ${G.passingGroups} of ${G.groupsTotal} groups pass; ${G.needed} were needed. ${G.wording}`, '');
    if (!G.pass) P('This is the pre-registered honest-null wording. Consequence registered in eval-plan 7: the request layer is described as convenience and transparency, not accuracy. It does not say that requests are useless: the references are the best of 12 existing methods, not what a given user asked for, and a request such as "darker" can move away from them by design.', '');
  }
  if (goldDev) { const G = goldDev.footer.summary.G3; P('### Development split, arm A5 (dev only)', '', `Record \`${goldDev.name}\`, ${goldDev.footer.summary.images} dev images, ${goldDev.footer.summary.pairs} pairs, A3 computed alongside (dev only). ${G.passingGroups} of ${G.groupsTotal} dev groups pass the G3 group condition. Dev numbers are not evidence for any claim.`, '', g3Table(G), ''); }
  for (const [k, gate] of [['b', 'G4'], ['c', 'G5']]) {
    const r = ho3[k] && ho3[k].footer ? ho3[k] : null;
    if (!r) continue;
    const s = r.footer.summary;
    P(`### Held-out result HO-3${k} (one run): ${gate}`, '', `Record \`${r.name}\` (SHA-256 \`${r.sha256}\`), code commit \`${r.header.codeCommit}\`, ${r.header.setSize} held-out requests, every level installed (Regions included). Language model: ${r.header.llm.entry}, prompt ${r.header.llm.prompt}, ${r.header.llm.browser}, adapter ${r.header.llm.adapter.vendor || 'n/a'} ${r.header.llm.adapter.architecture || ''}. Proportions are k of n with Wilson 95 % intervals; no tier has a pass mark, and differences under 3 requests on a pooled group are "not distinguishable".`, '', levelTable(s.levels), '');
    if (gate === 'G4') P(g4Block(s.G4), '', `**G4 result: ${s.G4.pass ? 'PASS (every sub-condition met)' : 'FAIL (at least one sub-condition not met)'}.** Each sub-condition is reported separately:`, '', ...s.G4.statements.map((x) => `- ${x}`), '');
    else P(`**G5 (descriptive, pre-registered wording): d = ${s.G5.d}** (Wide ${s.G5.wideBC} minus Standard ${s.G5.standardBC} exact on B+C, n = ${s.G5.n}; Wilson 95 %: Wide ${pct(s.G5.wideCI[0], 0)} to ${pct(s.G5.wideCI[1], 0)}, Standard ${pct(s.G5.standardCI[0], 0)} to ${pct(s.G5.standardCI[1], 0)}). Wording: "${s.G5.wording}". By tier: B ${s.G5.byTier.B.wide} against ${s.G5.byTier.B.standard} of ${s.G5.byTier.B.n}, C ${s.G5.byTier.C.wide} against ${s.G5.byTier.C.standard} of ${s.G5.byTier.C.n}.`, '');
    if (s.wideDiagnostics) P(`Wide diagnostics: ${s.wideDiagnostics.viaLlm} requests answered by the language model, ${s.wideDiagnostics.viaFallback} by the Standard matcher after a refusal, ${s.wideDiagnostics.refusals} refusals; ${s.wideDiagnostics.retried} needed the retry; parse time p50 ${Math.round(s.wideDiagnostics.p50Ms / 100) / 10} s, p95 ${Math.round(s.wideDiagnostics.p95Ms / 100) / 10} s on this machine; ${s.wideDiagnostics.offOriginRequests} off-origin requests.`, '');
  }
  if (promptChoice) P('### Language-model prompt choice (dev only, Amendment A3)', '', `Rule: ${promptChoice.rule}. ${promptChoice.variants.map((v) => `${v.prompt} (record \`${v.record}\`): ${v.wrongActions} wrong actions, ${v.unneededClarifications} unneeded clarifications, ${v.exact} exact of 30`).join('; ')}. Chosen: ${promptChoice.chosen}.`, '');
  if (allDev) P('### Development split, all three levels on the frozen parameters (dev only)', '', `Record \`${allDev.name}\`.`, '', levelTable(allDev.footer.summary.levels), '');
  if (adversarial) P('### AC-22 with the real language model', '', `\`eval/results/adversarial-wide.json\`: ${adversarial.summary.cases} adversarial and fuzz requests (malformed, over-long, injection-style, out-of-schema, random) through the language model with no fallback. ${adversarial.summary.ok} of ${adversarial.summary.cases} outcomes were a plan that passed the validator or an honest refusal (${Object.entries(adversarial.summary.outcomes).map(([k, v]) => `${k} ${v}`).join(', ')}); ${adversarial.summary.pass ? 'AC-22 holds' : 'AC-22 does not hold'}. A valid plan can still be an edit the user did not want (${adversarial.summary.editsOnInjection} of the 40 injection-style and ${adversarial.summary.editsOnOutOfSchema} of the 40 out-of-schema requests produced colour edits): AC-22 checks that nothing outside the fixed edits can happen, not that the model understood.`, '');
}
export function readmeSection(d) {
  const { ho1, gates, ho2 } = d;
  const s = ho1 && ho1.footer ? ho1.footer.summary : null;
  const o = ['<!-- eval-results:start -->', '## Evaluation results (UIEB benchmark)', ''];
  o.push('How it was tested, in four sentences: the 890 UIEB raw images with references were split by a hash of their identifier into a development part (about 28 %) used for tuning and a held-out part (about 72 %) used once; the gates and the split were committed before any image was processed; each held-out decision was run exactly once and its record is never edited; and the result is reported whichever way it falls.', '');
  o.push('The UIEB reference images are the best existing output among 12 enhancement methods (chosen by 50 volunteers), not ground truth. Every number below measures closeness to those references. This evaluation says nothing about real users.', '');
  if (!s) { o.push('Held-out result HO-1: not run yet.', '<!-- eval-results:end -->'); return o.join('\n'); }
  const a = s.arms;
  o.push(`Held-out images: ${s.n}. Lower dE00 (CIEDE2000) is closer to the reference.`, '', '| Arm | Median dE00 | Mean dE00 | Mean PSNR (dB) | Mean SSIM |', '|---|---|---|---|---|');
  for (const [k, n] of [['A0', 'No change'], ['A1', 'Generic auto-enhance'], ['A2', 'Gray-world white balance'], ['A3', 'Lite auto-correct'], ['A9', 'Oracle (sees the reference, 5 parameters; not achievable)']]) if (a[k]) o.push(`| ${n} | ${f(a[k].de00.median)} | ${f(a[k].de00.mean)} | ${f(a[k].psnr.mean)} | ${f(a[k].ssim.mean, 3)} |`);
  o.push('', `**Gate G1: ${s.G1.pass ? 'pass' : 'fail'}.** Lite versus generic auto-enhance: median dE00 improvement ${f(s.G1.medianImprovement, 2)} (95 % interval ${f(s.G1.ci.lo, 2)} to ${f(s.G1.ci.hi, 2)}), win rate ${pct(s.G1.winRate)}, median PSNR difference ${f(s.G1.medianPsnrDifference, 2)} dB. Pre-registered pass: improvement at least 1.0, interval above 0, win rate at least 55 %, PSNR not worse by more than 0.5 dB.`);
  o.push('', s.G1.wording, '');
  if (s.G6) o.push(`Headroom (G6, descriptive): Lite closes ${pct(s.G6.fractionClosedByMeans)} of the gap between no change and the oracle, by means.`, '');
  o.push(`No-reference scores (G7, descriptive): UCIQE and UIQM put the no-change image above Lite on ${pct(s.G7.shareA0AboveA3.either)} of images (either metric); Kendall tau-b with the dE00 ordering over four arms: UCIQE ${f(s.G7.kendallTauUciqe, 2)}, UIQM ${f(s.G7.kendallTauUiqm, 2)}.`, '');
  const s2 = ho2 && ho2.footer ? ho2.footer.summary : null;
  if (s2) o.push(`**Gate G2 (on-device depth model, Standard level): ${s2.G2.pass ? 'pass' : 'fail'}.** Lite plus depth versus Lite: median dE00 improvement ${f(s2.G2.medianImprovement, 2)} (95 % interval ${f(s2.G2.ci.lo, 2)} to ${f(s2.G2.ci.hi, 2)}), mean ${f(s2.G2.meanImprovement, 3)}; depth was used on ${pct(s2.G2.depthUsed.share)} of ${s2.n} held-out images. Pre-registered pass: improvement at least 0.3, interval above 0, at most 5 % of images worse by more than 3.`, '', s2.G2.wording, '');
  const h3 = d.ho3 || {};
  const s3a = h3.a && h3.a.footer ? h3.a.footer.summary.G3 : null;
  if (s3a) o.push(`**Gate G3 (value of the intended edit): ${s3a.pass ? 'pass' : 'fail'}.** Applying each request's expected edit after Lite auto-correct (the gold plan, no request layer) improved median dE00 by at least 0.5 with an interval above 0 in ${s3a.passingGroups} of ${s3a.groupsTotal} held-out request groups (${s3a.needed} needed).`, '', s3a.wording, '');
  const s3b = h3.b && h3.b.footer ? h3.b.footer.summary : null;
  if (s3b) {
    const L = s3b.levels, row = (k) => `| ${k} | ${['lite', 'standard', 'wide'].map((l) => `${L[l].pooled[k].k} of ${L[l].pooled[k].n}`).join(' | ')} |`;
    o.push(`**Gate G4 (parse quality on 30 held-out requests): ${s3b.G4.pass ? 'pass' : 'fail'}.**`, '', '| Pooled group | Rule phrase box (not AI) | Standard matcher (23 MB) | Wide language model (290 MB) |', '|---|---|---|---|', row('A+B exact'), row('B+C exact'), row('A+B+C wrong action'), row('D+E no edit executed'), '', ...s3b.G4.statements.map((x) => `- ${x}`), '');
  }
  const s3c = h3.c && h3.c.footer ? h3.c.footer.summary : null;
  if (s3c) o.push(`**G5 (matcher versus language model on the 14 loose and compound held-out requests, descriptive): d = ${s3c.G5.d}.** ${s3c.G5.wording[0].toUpperCase()}${s3c.G5.wording.slice(1)} (Wide ${s3c.G5.wideBC} of 14, Standard ${s3c.G5.standardBC} of 14). Wide results apply to the 16-bit build only.`, '');
  o.push(`What this does not show: no real-user effect, one dataset, one machine, references that are not ground truth, UCIQE and UIQM from our own port that is not cross-validated, constants tuned on the development part${s3b ? ', and a request set of 60 written requests (30 held out), so the parse intervals are wide' : ', and nothing yet about how well the on-device matcher parses requests (no held-out parse run)'}. Full tables, tuning history and records: \`docs/EVAL-REPORT.md\` and \`eval/records/\`.`, '<!-- eval-results:end -->');
  return o.join('\n');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const d = collect();
  fs.mkdirSync(path.join(REPO_ROOT, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(REPO_ROOT, 'docs', 'EVAL-REPORT.md'), render(d) + '\n');
  fs.mkdirSync(E('published'), { recursive: true });
  const s = d.ho1 && d.ho1.footer ? d.ho1.footer.summary : null;
  fs.writeFileSync(E('published/summary.json'), JSON.stringify({ v: 1, note: 'Numbers only. UIEB references are best existing output, not ground truth.', heldout: s ? { record: d.ho1.name, decision: 'HO-1', ...s } : null, heldoutHO2: d.ho2 && d.ho2.footer ? { record: d.ho2.name, decision: 'HO-2', ...d.ho2.footer.summary } : null, ...Object.fromEntries(['a', 'b', 'c'].filter((k) => d.ho3[k] && d.ho3[k].footer).map((k) => [`heldoutHO3${k}`, { record: d.ho3[k].name, decision: `HO-3${k}`, ...d.ho3[k].footer.summary }])), devFinal: d.devFinal ? { record: d.devFinal.name, ...d.devFinal.footer.summary } : null, parseDev: d.parseDev ? { record: d.parseDev.name, ...d.parseDev.footer.summary } : null, tuning: d.tuning }, null, 1) + '\n');
  if (process.argv.includes('--readme')) {
    const rp = path.join(REPO_ROOT, 'README.md');
    let t = fs.readFileSync(rp, 'utf8');
    const sec = readmeSection(d);
    if (t.includes('<!-- eval-results:start -->')) t = t.replace(/<!-- eval-results:start -->[\s\S]*<!-- eval-results:end -->/, sec);
    else t = t.replace('## Licence', `${sec}\n## Licence`);
    fs.writeFileSync(rp, t);
  }
  console.log('wrote docs/EVAL-REPORT.md and eval/published/summary.json');
}
