// Arms A0 to A3 and A9 on one decoded image (eval-plan 4). Everything goes through the product's own src/pipeline modules.
import { analyse, autoCorrectState, ANALYSIS_SIDE } from '../../src/pipeline/analyse.mjs';
import { renderImage } from '../../src/pipeline/render.mjs';
import { downscale } from '../../src/pipeline/proxy.mjs';
import { identityState, setParam } from '../../src/core/schema.mjs';
import { coordinateSearch } from '../../src/pipeline/looks.mjs';
import { genericAutoEnhance, grayWorld } from './baselines.mjs';
import { labOfImage, meanDeltaE00Lab } from '../metrics/ciede.mjs';
import { depthEstimate } from '../../src/pipeline/depth.mjs';
export const ORACLE = Object.freeze({
  proxySide: 256, scoreSide: 512, passes: 3, candidates: 7,
  subset: Object.freeze([
    { id: 'red_recovery', min: 0, max: 1 },
    { id: 'wb_strength', min: 0, max: 1 },
    { id: 'dehaze', min: 0, max: 0.7 },
    { id: 'exposure', min: -1, max: 1 },
    { id: 'saturation', min: -0.5, max: 0.5 },
  ]),
});
export const ARM_IDS = Object.freeze(['A0', 'A1', 'A2', 'A3', 'A9']);
// Arms with an on-device model input (M8). A4 needs a depth map ({width, height, data}) from eval/lib/depth-node.mjs.
export const MODEL_ARM_IDS = Object.freeze(['A4']);
// auto: the Auto-correct constants (from params-frozen.json). depth: the A4 depth map. Returns { out: { A0: img, ... }, info }.
export function renderArms(raw, ref, { auto, arms = ARM_IDS, depth = null } = {}) {
  const want = new Set(arms);
  const out = {};
  const info = {};
  const analysis = want.has('A2') || want.has('A3') || want.has('A4') || want.has('A9') ? analyse(raw) : null;
  if (want.has('A0')) out.A0 = raw;
  if (want.has('A1')) out.A1 = genericAutoEnhance(raw);
  if (want.has('A2')) out.A2 = grayWorld(raw, analysis);
  if (want.has('A3')) {
    const st = autoCorrectState(analysis, auto);
    info.A3 = st;
    out.A3 = renderImage(raw, st, analysis);
  }
  // A4 (design 7.2, eval-plan 4): the A3 state with use_depth on; the depth fit runs on the 512 px analysis grid with the analysis background light.
  // When the guard rejects the map, the render is the A3 render exactly (the Lite estimate).
  if (want.has('A4')) {
    if (!depth) throw new Error('arm A4 needs a depth map');
    const st = { ...autoCorrectState(analysis, auto), use_depth: true };
    const fit = depthEstimate(downscale(raw, ANALYSIS_SIDE), depth, analysis.background);
    info.A4 = { used: fit.used, reason: fit.used ? null : fit.reason, betaRG: fit.used ? fit.beta[0] / fit.beta[1] : null, r2: fit.r2 === undefined ? null : fit.r2, dehaze: st.global.dehaze };
    out.A4 = renderImage(raw, st, { ...analysis, depth: fit });
  }
  if (want.has('A9')) {
    const small = downscale(raw, ORACLE.proxySide);
    const refLab = labOfImage(downscale(ref, ORACLE.proxySide));
    const toState = (values) => { let s = identityState(); for (const [id, v] of Object.entries(values)) s = setParam(s, id, v); return s; };
    const r = coordinateSearch((values) => meanDeltaE00Lab(labOfImage(renderImage(small, toState(values), analysis)), refLab), ORACLE.subset.map((p) => ({ ...p })), ORACLE.passes, ORACLE.candidates);
    const best = toState(r.values);
    info.A9 = { values: r.values, evaluations: r.evaluations };
    out.A9 = renderImage(downscale(raw, ORACLE.scoreSide), best, analysis);
  }
  return { out, info };
}
