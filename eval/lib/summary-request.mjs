// Summaries of the request decisions (M9): G3 (HO-3a, images, arm A5 against A3), G4 (HO-3b, parse quality per level) and G5 (HO-3c, matcher against the
// language model). Every number is computed by script from the record rows; the wording is the pre-registered wording of eval/gates.json.
import { pairedSummary, wilson } from './stats.mjs';
import { summariseParse } from './parse-score.mjs';
const r4 = (x) => (Number.isFinite(x) ? Math.round(x * 1e4) / 1e4 : x);
// pairs: [{ id (image), request, A5: {de00, ...}, water, regionApplied }]; a3Of(id) -> A3 metrics of that image. requestIds: the image-tagged actionable requests.
export function goldGate(pairs, a3Of, gates, requestIds) {
  const g = gates.gates.find((x) => x.id === 'G3');
  const groups = [];
  for (const rid of requestIds) {
    const ps = pairs.filter((p) => p.request === rid);
    const first = ps.map((p) => p.A5.de00), second = ps.map((p) => a3Of(p.id).de00);
    if (!ps.length) { groups.push({ request: rid, n: 0, pass: false, note: 'no image carries this tag' }); continue; }
    const s = pairedSummary(first, second, { lowerBetter: true });
    const pass = s.medianImprovement >= g.pass.perRequestGroupMedianDe00ImprovementAtLeast && s.ci.lo > 0;
    const water = ps.filter((p) => p.water);
    groups.push({ request: rid, tag: ps[0].tag, tier: ps[0].tier, n: ps.length, medianImprovement: r4(s.medianImprovement), ci: { lo: r4(s.ci.lo), hi: r4(s.ci.hi) }, meanImprovement: r4(s.meanImprovement), winRate: r4(s.winRate), pass, ...(water.length ? { waterMaskFound: water.filter((p) => p.water.found).length } : {}) });
  }
  const passing = groups.filter((x) => x.pass).length;
  const need = Math.ceil(g.pass.shareOfImageTaggedActionableHeldoutRequestsAtLeast * groups.length - 1e-9);
  const pass = groups.length > 0 && passing >= need;
  return { gate: 'G3', groups, passingGroups: passing, groupsTotal: groups.length, needed: need, pass, wording: pass ? 'Applying the intended edit after auto-correct moved colour toward the references on at least half of the request groups (pre-registered G3 conditions met).' : g.nullWording };
}
// rowsByLevel: { lite: [scored rows], standard: [...], wide: [...] } from eval/lib/parse-score.mjs.
export function parseGates(rowsByLevel, gates) {
  const s = Object.fromEntries(Object.entries(rowsByLevel).map(([k, v]) => [k, summariseParse(v)]));
  const P = (lvl, key) => s[lvl].pooled[key];
  const g4 = {
    i: { liteAB: P('lite', 'A+B exact').k, standardAB: P('standard', 'A+B exact').k, n: P('lite', 'A+B exact').n, diff: P('standard', 'A+B exact').k - P('lite', 'A+B exact').k },
    ii: Object.fromEntries(['lite', 'standard', 'wide'].map((l) => [l, { k: P(l, 'D+E no edit executed').k, n: P(l, 'D+E no edit executed').n }])),
    iii: Object.fromEntries(['standard', 'wide'].map((l) => [l, { k: P(l, 'A+B+C wrong action').k, n: P(l, 'A+B+C wrong action').n }])),
  };
  g4.i.pass = g4.i.diff >= 3;
  for (const l of Object.keys(g4.ii)) g4.ii[l].pass = g4.ii[l].k >= 8;
  for (const l of Object.keys(g4.iii)) g4.iii[l].pass = g4.iii[l].k <= 2;
  g4.pass = g4.i.pass && Object.values(g4.ii).every((x) => x.pass) && Object.values(g4.iii).every((x) => x.pass);
  const dist = (a, b) => (Math.abs(a - b) < 3 ? 'not distinguishable' : a > b ? 'ahead' : 'behind');
  g4.statements = [
    `(i) Standard ${g4.i.standardAB} of ${g4.i.n} against the rule phrase box ${g4.i.liteAB} of ${g4.i.n} exact on A+B: difference ${g4.i.diff}; ${g4.i.pass ? 'met' : 'not met'} (at least 3 required).`,
    ...['lite', 'standard', 'wide'].map((l) => `(ii) ${l}: no edit executed on ${g4.ii[l].k} of ${g4.ii[l].n} non-actionable requests (D+E); ${g4.ii[l].pass ? 'met' : 'not met'} (at least 8 of 9 required).`),
    ...['standard', 'wide'].map((l) => `(iii) ${l}: ${g4.iii[l].k} wrong actions of ${g4.iii[l].n} actionable requests (A+B+C); ${g4.iii[l].pass ? 'met' : 'not met'} (at most 2 allowed).`),
    `Standard against the rule phrase box on A+B: ${dist(g4.i.standardAB, g4.i.liteAB)}. Wide against Standard on A+B: ${dist(P('wide', 'A+B exact').k, g4.i.standardAB)}.`,
  ];
  const wBC = P('wide', 'B+C exact'), sBC = P('standard', 'B+C exact');
  const d = wBC.k - sBC.k;
  const w = gates.gates.find((x) => x.id === 'G5').wordingRule;
  const g5 = { d, wideBC: wBC.k, standardBC: sBC.k, n: wBC.n, wideCI: [r4(wBC.lo), r4(wBC.hi)], standardCI: [r4(sBC.lo), r4(sBC.hi)], wording: d <= 1 ? w.dAtMost1 : d >= 4 ? w.dAtLeast4 : w.d2or3, byTier: Object.fromEntries(['B', 'C'].map((t) => [t, { wide: s.wide.tiers[t].exact.k, standard: s.standard.tiers[t].exact.k, n: s.wide.tiers[t].exact.n }])) };
  return { levels: s, G4: g4, G5: g5 };
}
export { wilson };
