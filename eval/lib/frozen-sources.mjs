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
import { DEPTH_TRANSFORM } from '../../src/pipeline/depth.mjs';
import { MATCHER_GRID, MATCHER_THRESHOLDS } from '../../src/lang/matcher.mjs';
import { SYSTEM_PROMPT, FEW_SHOT, PLAN_JSON_SCHEMA, LLM_SAMPLING, LLM_PROMPT_VERSION, LLM_PROMPT_ID } from '../../src/lang/llm-prompt.mjs';
import crypto from 'node:crypto';
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel));
export const hashOfFiles = (rels) => sha256(rels.map((r) => `${r}\n${sha256(read(r))}\n`).join(''));
export const METRIC_FILES = ['eval/metrics/common.mjs', 'eval/metrics/ciede.mjs', 'eval/metrics/psnr.mjs', 'eval/metrics/ssim.mjs', 'eval/metrics/uciqe.mjs', 'eval/metrics/uiqm.mjs', 'eval/metrics/index.mjs', 'src/core/colour.mjs'];
export const RULE_FILES = ['src/lang/lexicon.mjs', 'src/lang/rules.mjs', 'src/lang/plan.mjs'];
// A4: the depth input tensor, the transform and the depth-aided render step. request: the matcher code and its shipped exemplar copy.
export const DEPTH_FILES = ['src/ai/preprocess.mjs', 'src/pipeline/depth.mjs', 'eval/lib/depth-node.mjs'];
export const MATCHER_FILES = ['src/lang/matcher.mjs', 'src/lang/exemplars.json'];
// request (M9): the language-model prompt, decision code and client. The weight files are hashed through the manifest (sizes and SHA-256 of all 12 files).
export const LLM_FILES = ['src/lang/llm-prompt.mjs', 'src/lang/llm-plan.mjs', 'src/ai/llm-client.mjs'];
function llmFilesSha() {
  const man = JSON.parse(read('eval/evaluated-models.json')); // the language model left the product in M10; its entry is kept here as evidence
  const m = man.models.find((x) => x.id === 'llm-f16');
  return m ? sha256(m.files.map((f) => `${f.path} ${f.size} ${f.sha256}`).join('\n')) : null;
}
const modelSha = (repo, file) => { const p = path.join(REPO_ROOT, 'models', ...repo.split('/'), ...file.split('/')); return fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : null; };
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
  // A4: depth (arm A4, M8), set in M8 before HO-2 and locked by it.
  put('A4', 'depth.model', { repo: 'onnx-community/depth-anything-v2-small', file: 'onnx/model_uint8.onnx', sha256: modelSha('onnx-community/depth-anything-v2-small', 'onnx/model_uint8.onnx') });
  put('A4', 'depth.transform', { ...DEPTH_TRANSFORM });
  put('A4', 'depth.runtime', { library: '@huggingface/transformers 3.8.1', provider: 'onnxruntime-node CPU', dtype: 'uint8', input: 'src/ai/preprocess.mjs depthInput (longer side 518, multiple of 14, area resample, ImageNet normalisation)' });
  put('A4', 'depth.source_sha256', hashOfFiles(DEPTH_FILES));
  // request: arms A5 to A8 (M9). Matcher thresholds, prompt and model hashes do not exist yet and are set before HO-3a.
  put('request', 'intent_table', INTENT_TABLE);
  put('request', 'fractions', FRACTIONS);
  put('request', 'rules.source_sha256', hashOfFiles(RULE_FILES));
  put('request', 'water_mask', { hueTolerance: 35, minChroma: 3 });
  put('request', 'requests.sha256', sha256(read('eval/requests.json')));
  put('request', 'exemplars.sha256', sha256(read('eval/exemplars.json')));
  put('request', 'matcher', { ...MATCHER_THRESHOLDS, grid: MATCHER_GRID, model: { repo: 'Xenova/all-MiniLM-L6-v2', file: 'onnx/model_quantized.onnx', sha256: modelSha('Xenova/all-MiniLM-L6-v2', 'onnx/model_quantized.onnx') } });
  put('request', 'matcher.source_sha256', hashOfFiles(MATCHER_FILES));
  // M9: the Wide language model (arm A8 and the Wide level of HO-3b and HO-3c). Results apply to the f16 build only (eval-plan 4, A8).
  put('request', 'llm', {
    model: { repo: 'mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC', build: 'q4f16_1', runtime: '@mlc-ai/web-llm 0.2.89 (WebGPU, headless Edge)', files_sha256: llmFilesSha() },
    prompt: LLM_PROMPT_ID, prompt_sha256: sha256(JSON.stringify({ system: SYSTEM_PROMPT, fewShot: FEW_SHOT, version: LLM_PROMPT_VERSION })),
    schema_sha256: sha256(JSON.stringify(PLAN_JSON_SCHEMA)),
    sampling: { ...LLM_SAMPLING, constrained: 'json_object with PLAN_JSON_SCHEMA', retries: 1, fallback: 'Standard matcher if installed, else the rules (design 11.3)' },
  });
  put('request', 'llm.source_sha256', hashOfFiles(LLM_FILES));
  return { v: 1, note: 'Frozen parameters of eval-plan sections 3 and 7. Every key has an owner (core, A4 or request); core keys are locked by HO-1, A4 keys by HO-2, request keys by the first of HO-3a/b/c. null means "not defined yet; set by the owner decision before its run".', keys };
}
export function frozenText(f = buildFrozen()) { return JSON.stringify({ v: f.v, note: f.note, keys: Object.fromEntries(Object.keys(f.keys).sort().map((k) => [k, f.keys[k]])) }, null, 1) + '\n'; }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.writeFileSync(path.join(REPO_ROOT, 'eval/params-frozen.json'), frozenText());
  console.log('wrote eval/params-frozen.json');
}

