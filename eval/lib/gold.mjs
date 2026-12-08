// Arm A5, the gold plan (eval-plan 4 and 5.3; decision HO-3a, gate G3). For an image and a request that applies to it (the image carries the request's tag),
// A5 is the Lite Auto-correct state (A3) followed by the request's expected plan, applied with the product's own deterministic mapping (lang/plan.mjs).
// No request layer is involved: A5 measures the value of the edit itself. Region operations target the water; the benchmark cannot ask a human, so the
// proposed mask (the Lite water heuristic, pipeline/masks.mjs, with the frozen request.water_mask settings) is accepted as is ("proposed mask accepted
// unchanged", eval-plan 5.3). When the heuristic finds no water, the region part is not applied and the row says so.
import path from 'node:path';
import { decodeFile } from './decode.mjs';
import { analyse, autoCorrectState } from '../../src/pipeline/analyse.mjs';
import { renderImage } from '../../src/pipeline/render.mjs';
import { estimateWaterMask } from '../../src/pipeline/masks.mjs';
import { applyPlan } from '../../src/lang/plan.mjs';
import { cloneState } from '../../src/core/schema.mjs';
import { tagsOf, tagStats } from './tags.mjs';
import { prepareReference, measure } from '../metrics/index.mjs';
import { SETS } from '../precheck.mjs';
export const GOLD_FEATHER = 8; // the feather the product gives an accepted mask (ui/view-masks.mjs DEFAULT_FEATHER; a test checks they are equal)
const round = (x, d = 6) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : x);
const roundRow = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v]));
// The EditPlan of a request's expected outcome (only "plan" requests; unsupported clauses have no operation).
export function goldPlan(request) {
  if (request.expected.kind !== 'plan') return null;
  return { v: 1, ops: request.expected.ops.map((o) => ({ intent: o.intent, amount: o.degree, target: o.target === 'global' || o.target === undefined ? 'global' : { region: o.target.region } })), clarify: null, unsupported: [] };
}
// Requests whose A5 is measured: actionable (tiers A, B, C), image-tagged (tag other than "none"), of the given split.
export function goldRequests(requests, split) { return requests.filter((r) => r.split === split && 'ABC'.includes(r.tier) && r.tag !== 'none' && r.expected.kind === 'plan'); }
// The A5 state of one image for one request. Returns { state, water: {found, coverage} | null, regionApplied }.
export function goldState(raw, analysis, a3State, request, waterOpts) {
  const res = applyPlan(a3State, goldPlan(request), { autoState: a3State });
  const state = cloneState(res.state);
  let water = null, regionApplied = false;
  const masks = new Map();
  for (const chip of res.chips) {
    if (chip.phrase !== 'water') continue; // the expected plans name no other region
    const m = estimateWaterMask(raw, analysis.estimate.castHueDeg, waterOpts);
    water = { found: !!m.found, coverage: round(m.coverage) };
    if (!m.found) continue;
    masks.set('water', { w: m.width, h: m.height, data: m.data, version: 1 });
    state.regions.push({ mask: 'water', feather: GOLD_FEATHER, ops: chip.ops });
    regionApplied = true;
  }
  return { state, water, regionApplied, masks };
}
// One image: A5 for every applicable request, and (dev only, withA3) the A3 metrics. On held-out images A3 is read from the HO-1 record, never computed here.
export function processGold({ dir, id, ext = '.png', auto, requests, thresholds, waterOpts, withA3 = false }) {
  const raw = decodeFile(path.join(dir, ...SETS.raw.split('/'), id + ext));
  const ref = decodeFile(path.join(dir, ...SETS.reference.split('/'), id + ext));
  const analysis = analyse(raw);
  const a3 = autoCorrectState(analysis, auto);
  const pr = prepareReference(ref);
  const tags = tagsOf(tagStats(raw), thresholds); // the image tags are computed from the raw image only (eval-plan 5.3), with the frozen thresholds
  const out = { id, tags, A3: withA3 ? roundRow(measure(renderImage(raw, a3, analysis), pr)) : null, pairs: [] };
  for (const r of requests) {
    if (!tags.includes(r.tag)) continue;
    const g = goldState(raw, analysis, a3, r, waterOpts);
    const img = renderImage(raw, g.state, analysis, null, g.masks);
    out.pairs.push({ request: r.id, tier: r.tier, tag: r.tag, A5: roundRow(measure(img, pr)), water: g.water, regionApplied: g.regionApplied });
  }
  return out;
}
export const process = processGold;
