// Builds the content of eval/params-frozen.json from the code constants and source hashes (eval-plan 3, 6.1, 7). Every key carries its owner.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from './frozen.mjs';
import { AUTO, ANALYSIS_SIDE } from '../../src/pipeline/analyse.mjs';
import { PIPELINE_CONSTANTS } from '../../src/core/schema.mjs';
import { INTENT_TABLE, FRACTIONS } from '../../src/lang/plan.mjs';
import { BASELINE } from './baselines.mjs';
import { ORACLE } from './arms.mjs';
import { BOOTSTRAP } from './stats.mjs';
import { TAGS, TAG_QUANTILE } from './tags.mjs';
import { METRIC_SIDE } from '../metrics/common.mjs';
import { PSNR_CAP } from '../metrics/psnr.mjs';
import { SSIM } from '../metrics/ssim.mjs';
import { UCIQE_COEFFS } from '../metrics/uciqe.mjs';
import { UIQM_COEFFS, BLOCK, PLIP_GAMMA } from '../metrics/uiqm.mjs';
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel));
export const hashOfFiles = (rels) => sha256(rels.map((r) => `${r}\n${sha256(read(r))}\n`).join(''));
export const METRIC_FILES = ['eval/metrics/common.mjs', 'eval/metrics/ciede.mjs', 'eval/metrics/psnr.mjs', 'eval/metrics/ssim.mjs', 'eval/metrics/uciqe.mjs', 'eval/metrics/uiqm.mjs', 'eval/metrics/index.mjs', 'src/core/colour.mjs'];
export const RULE_FILES = ['src/lang/lexicon.mjs', 'src/lang/rules.mjs', 'src/lang/plan.mjs'];
export function buildFrozen() {
  const keys = {};
  const put = (owner, name, value) => { keys[`${owner}.${name}`] = { owner, value }; };
  for (const [k, v] of Object.entries(AUTO)) put('core', `auto.${k}`, v);
  for (const [k, v] of Object.entries(PIPELINE_CONSTANTS)) put('core', `pipeline.${k}`, v);
  put('core', 'analysis.side', ANALYSIS_SIDE);
  put('core', 'metrics.side', METRIC_SIDE);
  put('core', 'metrics.psnrCap', PSNR_CAP);
  put('core', 'metrics.ssim', SSIM);
  put('core', 'metrics.uciqe', UCIQE_COEFFS);
  put('core', 'metrics.uiqm', { ...UIQM_COEFFS, block: BLOCK, plipGamma: PLIP_GAMMA });
  put('core', 'metrics.pinnedReference', { repo: 'xueleichen/PSNR-SSIM-UCIQE-UIQM-Python', commit: 'a5913356e54db4ace17cbc1398348d14726e21b0', file: 'nevaluate.py', crossValidated: false });
  put('core', 'metrics.source_sha256', hashOfFiles(METRIC_FILES));
  put('core', 'downscale.source_sha256', hashOfFiles(['src/pipeline/proxy.mjs']));
  put('core', 'baseline.a1', BASELINE.a1);
  put('core', 'baseline.a2', BASELINE.a2);
  put('core', 'baseline.source_sha256', hashOfFiles(['eval/lib/baselines.mjs']));
  put('core', 'oracle', ORACLE);
  put('core', 'stats.bootstrap', BOOTSTRAP);
  put('core', 'split.sha256', sha256(read('eval/split.json')));
  put('core', 'tags.definition', { tags: TAGS, quantile: TAG_QUANTILE });
  const tagsPath = path.join(REPO_ROOT, 'eval/tags.json');
  put('core', 'tags.thresholds', fs.existsSync(tagsPath) ? JSON.parse(fs.readFileSync(tagsPath, 'utf8')).thresholds : null);
  // A4: depth (arm A4, M8). Values that do not exist yet are null and are set in M8 before HO-2.
  put('A4', 'depth.model', { repo: 'onnx-community/depth-anything-v2-small', file: 'onnx/model_uint8.onnx', sha256: null });
  put('A4', 'depth.transform', { percentileLo: 0.02, percentileHi: 0.98, unusableRange: 1e-6, patch: 16, rClamp: 0.98, huberDeltaMad: 1.35, pooledR2Min: 0.2, tMin: 0.2 });
  // request: arms A5 to A8 (M9). Matcher thresholds, prompt and model hashes do not exist yet and are set before HO-3a.
  put('request', 'intent_table', INTENT_TABLE);
  put('request', 'fractions', FRACTIONS);
  put('request', 'rules.source_sha256', hashOfFiles(RULE_FILES));
  put('request', 'water_mask', { hueTolerance: 35, minChroma: 3 });
  put('request', 'requests.sha256', sha256(read('eval/requests.json')));
  put('request', 'exemplars.sha256', sha256(read('eval/exemplars.json')));
  put('request', 'matcher', { tau_hi: null, tau_lo: null, delta: null, grid: null, model: null });
  put('request', 'llm', { model: null, prompt_sha256: null, schema_sha256: null, sampling: null });
  return { v: 1, note: 'Frozen parameters of eval-plan sections 3 and 7. Every key has an owner (core, A4 or request); core keys are locked by HO-1, A4 keys by HO-2, request keys by the first of HO-3a/b/c. null means "not defined yet; set by the owner decision before its run".', keys };
}
export function frozenText(f = buildFrozen()) { return JSON.stringify({ v: f.v, note: f.note, keys: Object.fromEntries(Object.keys(f.keys).sort().map((k) => [k, f.keys[k]])) }, null, 1) + '\n'; }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.writeFileSync(path.join(REPO_ROOT, 'eval/params-frozen.json'), frozenText());
  console.log('wrote eval/params-frozen.json');
}

