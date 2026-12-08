// Writes data/results.json, the numbers the results page (results.html) shows, from the committed summary eval/published/summary.json and the pre-registered
// gate file eval/gates.json. Numbers only; nothing is typed by hand, and the null wordings are copied from the summary (they come from eval/gates.json).
// test/results.test.mjs checks that the file matches a fresh run of this script. No UIEB image or image-derived pixel is involved.
//   node scripts/make-results.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(REPO, ...rel.split('/')), 'utf8'));
const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;
export function buildResults() {
  const s = readJson('eval/published/summary.json');
  const gates = readJson('eval/gates.json');
  const reqs = new Map(readJson('eval/requests.json').requests.map((q) => [q.id, q.text]));
  const names = { A0: 'No change', A1: 'Generic auto-enhance', A2: 'Gray-world white balance', A3: 'Lite auto-correct', A9: 'Oracle (sees the reference, 5 parameters; not achievable)' };
  const arms = Object.keys(names).map((id) => { const a = s.heldout.arms[id]; return { id, name: names[id], medianDe00: r2(a.de00.median), meanDe00: r2(a.de00.mean), meanPsnr: r2(a.psnr.mean), meanSsim: r3(a.ssim.mean) }; });
  const g1 = s.heldout.G1, g2 = s.heldoutHO2.G2, g3 = s.heldoutHO3a.G3, g4 = s.heldoutHO3b.G4, g5 = s.heldoutHO3c.G5, lv = s.heldoutHO3b.levels;
  const nullWording = (id) => gates.gates.find((g) => g.id === id).nullWording || null;
  const pooled = (lvl, key) => lv[lvl].pooled[key];
  const groups = g3.groups.map((g) => ({ request: g.request, text: reqs.get(g.request) || null, tag: g.tag, tier: g.tier, n: g.n, medianImprovement: r2(g.medianImprovement), ci: [r2(g.ci.lo), r2(g.ci.hi)], pass: g.pass }));
  return {
    v: 1,
    source: 'eval/published/summary.json',
    heldoutImages: s.heldout.n,
    note: 'UIEB reference images are the best existing output among 12 enhancement methods, not ground truth. Every number measures closeness to those references.',
    arms,
    G1: { question: 'Does Lite auto-correct beat a generic auto-enhance against the references?', pass: g1.pass, medianImprovement: r2(g1.medianImprovement), ci: [r2(g1.ci.lo), r2(g1.ci.hi)], winRate: r3(g1.winRate), medianPsnrDifference: r2(g1.medianPsnrDifference), n: g1.n, wording: g1.wording, preRegistered: 'improvement at least 1.0, interval above 0, win rate at least 55 %, PSNR not worse by more than 0.5 dB' },
    G2: { question: 'Did the on-device depth model improve colour correction?', pass: g2.pass, medianImprovement: r2(g2.medianImprovement), ci: [r2(g2.ci.lo), r2(g2.ci.hi)], meanImprovement: r3(g2.meanImprovement), depthUsed: g2.depthUsed.k, n: g2.n, ties: g2.ties, wording: g2.wording, preRegistered: 'improvement at least 0.3, interval above 0, at most 5 % of images worse by more than 3', removed: 'The depth model was removed from the product after this result.' },
    G3: { question: 'Did applying the intended edit after auto-correct move colour toward the references?', pass: g3.pass, passingGroups: g3.passingGroups, groupsTotal: g3.groupsTotal, needed: g3.needed, images: s.heldoutHO3a.images, pairs: s.heldoutHO3a.pairs, wording: g3.wording, preRegistered: 'a group passes with median improvement at least 0.5 and an interval above 0; 9 of 17 groups needed', groups },
    G4: {
      question: 'Did the request layers understand 30 held-out requests?', pass: g4.pass, n: 30, wording: nullWording('G4'),
      pooled: { 'A+B exact': { n: 15, rules: pooled('lite', 'A+B exact').k, matcher: pooled('standard', 'A+B exact').k, languageModel: pooled('wide', 'A+B exact').k },
        'B+C exact': { n: 14, rules: pooled('lite', 'B+C exact').k, matcher: pooled('standard', 'B+C exact').k, languageModel: pooled('wide', 'B+C exact').k },
        'A+B+C wrong action': { n: 21, rules: pooled('lite', 'A+B+C wrong action').k, matcher: pooled('standard', 'A+B+C wrong action').k, languageModel: pooled('wide', 'A+B+C wrong action').k },
        'D+E no edit executed': { n: 9, rules: pooled('lite', 'D+E no edit executed').k, matcher: pooled('standard', 'D+E no edit executed').k, languageModel: pooled('wide', 'D+E no edit executed').k } },
      statements: g4.statements, removed: 'The language model was removed from the product after this result. The matcher and the rules stay.',
    },
    G5: { question: 'Matcher against language model on the 14 loose and compound requests (descriptive)', d: g5.d, matcher: g5.standardBC, languageModel: g5.wideBC, n: g5.n, wording: g5.wording },
    G6: { fractionClosedByMeans: r3(s.heldout.G6.fractionClosedByMeans) },
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(path.join(REPO, 'data'), { recursive: true });
  fs.writeFileSync(path.join(REPO, 'data', 'results.json'), JSON.stringify(buildResults(), null, 1) + '\n');
  console.log('wrote data/results.json');
}
