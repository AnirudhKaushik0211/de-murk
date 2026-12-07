# Underwater Enhancer: M0 feasibility spike report

Milestone M0 of the approved design (`.agents/tasks/underwater-enhancer/design.md` section 24). No product code was written. Everything ran on the reference machine (Windows, 14 cores, 32 GB, Intel Xe-LPG integrated GPU, WebGPU with `shader-f16`, no SharedArrayBuffer) in headless Edge 158.0.4370.61 over CDP. A short cross-check ran in headless Chrome 158.0.8127.88. All files came from a static server bound to 127.0.0.1 on a random port, same origin. Each configuration used a fresh browser profile. Date of runs: 2026-12-07.

Units: MB = 10^6 bytes. "ms" values are wall-clock `performance.now()` inside the worker unless stated.

Every number below is backed by a JSON file under `spike/logs/` (named in each section). Downloads are logged one line per file in `spike/logs/downloads.jsonl` (URL, bytes, sha256).

## 1. Summary table

| # | Item | Result | Key numbers |
|---|---|---|---|
| 1a | MiniLM `model_quantized.onnx` (q8), WASM | PASS | load 1371 ms cold, 1848 ms warm; 1 sentence 28 ms median; renderer peak 305 MB |
| 1b | MiniLM q8, WebGPU | PASS (runs), not useful | 133 ms median per sentence (5x slower than WASM) |
| 1c | CLIPSeg `model_q4f16.onnx`, WebGPU | **FAIL** | session creation aborts (ORT error code only) in all 7 session-option variants; loads on WASM |
| 1d | CLIPSeg `model_uint8.onnx`, WebGPU | **FAIL** (wrong output) | runs, but logits uncorrelated with the CPU result (Pearson 0.02, mask IoU 0.04) |
| 1e | CLIPSeg `model_uint8.onnx`, WASM | PASS | load 4623 ms; 1 prompt 2.1 s; 6 prompts 17.1 s; renderer peak 975 MB |
| 1f | CLIPSeg `model_q4f16.onnx`, WASM | PASS (runs) | 6 prompts 34.4 s; worse agreement than uint8 |
| 1g | Depth Anything V2 small, q4f16 WebGPU | PASS (runs) | load 2946 ms; 1882 ms median per new image (518 x 350); 1459 ms same-shape repeat; GPU process +728 MB |
| 1h | Depth uint8 WASM | PASS | load 2531 ms; 3021 ms median; renderer peak 562 MB |
| 1i | Depth uint8 WebGPU / q4f16 WASM | PASS (run) | 3991 ms / 5958 ms median; uint8 WebGPU GPU process +1687 MB |
| 2a | WebLLM Qwen2.5-0.5B q4f16_1 | PASS | cold load 8.2 s (local server), warm 3.5 s; 12/12 schema-valid with JSON-schema decoding; 0/12 without |
| 2b | WebLLM Qwen2.5-0.5B q4f32_1 (forced) | PASS on this f16 GPU | cold 7.7 s, warm 1.9 s; 12/12 schema-valid; same intents as f16 on 10/12 |
| 2c | Same-origin `appConfig`, `resolve/main` layout, `model_lib` | PASS | 0 off-origin requests; layout `/models/<repo>/resolve/main/<file>` works as is |
| 2d | WebLLM cache names | PASS (recorded) | `webllm/config`, `webllm/wasm`, `webllm/model` |
| 3a | LaMa `lama_fp32.onnx` tensor shapes | PASS | in `image` f32 [batch,3,512,512] 0..1, `mask` f32 [batch,1,512,512]; out `output` f32 [batch,3,512,512] in 0..255 |
| 3b | LaMa on WebGPU | **FAIL** | session builds in 33 to 39 s with CPU-fallback nodes, then `run()` aborts |
| 3c | LaMa on WASM | PASS | load 17.0 s; 26.2 s first, 27.3 s median per 512 x 512 run; renderer peak 1105 MB |
| 4a | CSP the libraries need | PASS (determined) | `script-src 'self' 'wasm-unsafe-eval'` is required and enough; `'unsafe-eval'` not needed; `blob:` not needed |
| 4b | SW intercepts dedicated-worker requests | PASS for fetch and XHR; WebSocket not covered | every ORT wasm, model, tokenizer, WebLLM shard and `.wasm` request was seen by the SW |
| 4c | Libraries load with lockdown first | PASS after one lockdown change | WebLLM bypassed the original lockdown via `Cache.prototype.add` (0 of 12 requests seen); wrapping `Cache.add/addAll` fixed it (12 of 12) |
| 4d | net-allowlist covers real model URLs | PASS | no request outside `/app/ /vendor/ /models/` (plus `/data/` used only by the spike) |
| 5a | Parity gate, depth q4f16 vs uint8 (design 4.5) | **FAIL** | Spearman min 0.913, mean 0.970 (gate: at least 0.95 on 10 images) |
| 5b | Parity gate, CLIPSeg q4f16 WebGPU vs uint8 | **FAIL** | q4f16 does not run on WebGPU |
| 5c | Browser uint8 vs Node uint8 (same file, same input tensors) | PARTIAL | depth Spearman min 0.965 (passes 0.95); CLIPSeg mask IoU 0.65 (fails 0.90) |
| 6a | Transformers.js pulls `sharp` in dev installs | YES (confirmed) | `sharp@0.34.5` and `onnxruntime-node@1.21.0` are hard dependencies |
| 6b | ORT Web licence file | PARTIAL | `onnxruntime-web` npm package declares MIT but ships no LICENSE file; upstream text not fetched |
| 6c | Transformers.js licence file | PASS | Apache-2.0 at `node_modules/@huggingface/transformers/LICENSE` |
| 6d | Places2 terms (LaMa training data) | PASS (read) | "non-commercial research and educational purposes", no image distribution |
| 6e | Training-data licences of other weights | PARTIAL | see section 8 |
| 7 | HTTP Range on the local server, both modes | PASS | 206 + Content-Range with range on; 200 whole body with range off; 8 MB chunks reassemble to the right sha256 |
| 8a | UIEB terms and download method | PASS (read, nothing downloaded) | unchanged from design 4.3 |
| 8b | EUVP licence | **NOT VERIFIED** | live page returns HTTP 403; archived page states no licence |

Total downloaded by the spike scripts: **1,129,540,731 bytes (1129.5 MB)**, of which 1,129,207,812 bytes are 94 files and 332,919 bytes are Hugging Face and Wikimedia API responses. Not counted in that total: the `npm install` transfer (not measured; `node_modules` is 421 MB on disk) and about 10 web pages read for licence terms (under 0.1 MB). `data-limit-reached.flag` was checked before each large download and never appeared.

## 2. Environment, versions and commands

- Node v24.19.0, npm 11.17.0. Local install only: `cd underwater-enhancer\spike; npm install --save-exact @huggingface/transformers@3.8.1 @mlc-ai/web-llm ajv`. This resolved `@huggingface/transformers 3.8.1` (bundles `onnxruntime-web 1.22.0-dev.20250409-89f8206ba4`, the same build fine-print-xray vendors), `@mlc-ai/web-llm 0.2.89`, `ajv 8.20.0`. The `transformers.min.js` sha256 equals fine-print-xray's vendored copy (`aa5002b7...`). The spike serves the npm copy so that the ORT `.wasm` file matches exactly.
- WebLLM model libraries: `v0_2_87/base/Qwen2-0.5B-Instruct-q4f16_1_cs1k-webgpu.wasm` (5,742,843 B) and the `q4f32_1` equivalent (5,713,183 B). These are the URLs WebLLM 0.2.89 lists in its prebuilt config, fetched once from `raw.githubusercontent.com` by `fetch-models.cjs` and then served same-origin.
- Test images: no underwater photos were found in the owner's Pictures, Desktop or Downloads folders. The only candidate was `Downloads\shark.jpeg` (18 KB), which was not used and not copied. Instead `fetch-images.cjs` downloaded 12 public-domain NOAA underwater photos from Wikimedia Commons as 1024 px thumbnails (2.76 MB). Licence and title per file are in `spike/logs/images-manifest.json`. They live in `spike/data/images/` (git-ignored). Models were run at 640 px on the long side.
- Scripts (all under `spike/`, run in this order):
  - `node fetch-models.cjs minilm depth clipseg qwen16 qwen32 qwen16-lib qwen32-lib lama`
  - `node fetch-images.cjs`
  - `node fetch-licences.cjs`
  - `node run-models.cjs all`
  - `node parity.cjs`
  - `node parity-isolate.cjs`
  - `node run-ort-probe.cjs`
  - `node run-lama.cjs`
  - `node run-llm.cjs`
  - `node run-csp.cjs`
  - `node run-range.cjs`
  - `node lib/onnx-info.cjs --write <files>`
  - `node make-montage.cjs`
- How memory was measured (`lib/mem.cjs`): private bytes and working set of every browser process started with the run's profile, sampled about every 0.5 s. "Renderer peak" is the largest single renderer process, which holds the page plus the dedicated worker (a few tens of MB of page baseline). "GPU process +N MB" is the GPU-process peak minus its idle baseline, about 580 MB on this integrated GPU. On this machine GPU buffers live in shared system memory and show up there. `performance.memory` is not available in workers, so per-worker JS heap could not be read separately. These numbers are process-level upper bounds, not exact model sizes.
- Visual check: `docs/m0-montage.png` shows, left to right, the input (NOAA public domain), depth from Node uint8, depth from browser q4f16 WebGPU, the CLIPSeg "water" mask, and the "a fish" mask (empty), with CLIPSeg run as browser uint8 WASM. `docs/m0-lama.png` shows input, mask and the LaMa WASM output.

## 3. Item 1: Transformers.js models (logs `m0-models-*.json`)

Setup per design 14 item 5: `allowRemoteModels=false`, `localModelPath='/models/'`, `wasmPaths` same origin, `numThreads=1`, `proxy=false`, worker entry imports `lockdown.mjs` first.

| Config | Load ms (cold / warm from cache) | Latency | Peak total MB (baseline about 905) | Renderer peak MB | GPU process MB (peak / idle) | Bytes served |
|---|---|---|---|---|---|---|
| minilm q8 wasm | 1371 / 1848 | 28 ms per sentence (median of 12); batch of 8: 235 ms | 1172 | 305 | 578 / 578 | 23,685,047 |
| minilm q8 webgpu | 1710 / 4358 | 133 ms; first 1154 ms | 1312 | 372 | 700 / 584 | 23,685,047 |
| clipseg uint8 wasm | 4623 / 1739 | 2.1 s for 1 prompt; 17.1 s for 6 prompts (median, 9 images) | 1861 | 975 | 613 / 579 | 140,371,439 |
| clipseg q4f16 wasm | 9498 / 2005 | 34.4 s for 6 prompts | 2166 | 977 | 1121 | 117,746,211 |
| clipseg uint8 webgpu | 8296 / 5651 | 28.5 s for 6 prompts (wrong output) | 2431 | 969 | 1569 / 579 | 140,371,439 |
| clipseg q4f16 webgpu | FAIL at load | | | | | |
| depth q4f16 webgpu | 2946 / 3405 | 1882 ms median per new image; 1459 ms same-shape repeat; first 8686 ms | 1768 | 451 | 1313 / 585 | 19,126,766 |
| depth uint8 wasm | 2531 / 1181 | 3021 ms median; 3080 ms same-shape repeat | 1452 | 562 | 624 / 577 | 27,259,300 |
| depth uint8 webgpu | 2067 / 2526 | 3991 ms | 2737 | 461 | 2265 / 578 | 27,259,300 |
| depth q4f16 wasm | 1703 / 1367 | 5958 ms | 1542 | 669 | 610 / 574 | 19,126,766 |
| Chrome: minilm q8 wasm | 3842 / 2340 | 30 ms | 1186 | 433 | 579 | same |
| Chrome: depth q4f16 webgpu | 3393 / 6373 | 4426 ms median, 3274 ms same-shape | 1719 | 444 | 1330 | same |

Notes:
- The depth input was 518 x 350 (`inputDims` [1,3,350,518]) and the output 350 x 518. CLIPSeg output is [prompts, 352, 352]. WebGPU recompiles shaders whenever the input shape changes, so the first image and each new aspect ratio cost extra time.
- Warm start: a second worker in the same profile loaded with no `.onnx` request reaching the server (`warmLoad.onnxFetchedFromServer=false`).
- Cache name: Transformers.js 3.8.1 has no cache-name setting. It hard-codes `caches.open("transformers-cache")`. Using our name requires `env.useCustomCache = true` and `env.customCache = {match, put}` over `caches.open('uwe-models-v1')`. With that, only `uwe-models-v1` was created in every run (`cacheInfo.names`).
- CLIPSeg q4f16 on WebGPU: `InferenceSession.create` throws a bare number (a WASM abort pointer) after about 6 s. This happened with the default options, optimisation disabled, basic optimisation, fixed free dimensions, NCHW layout, and the `['webgpu','wasm']` provider list. The same file loads on WASM (`m0-ort-probe-clipseg-q4f16.json`). The model uses `com.microsoft::MatMulNBits` (154 nodes) plus an `If` node. The root cause inside ORT was not identified.
- CLIPSeg uint8 on WebGPU produces numerically wrong logits (Pearson 0.02 against Node on identical inputs, `m0-parity-isolated.json`). Depth uint8 on WebGPU matches its WASM output (Pearson 0.999), so the problem is specific to CLIPSeg's integer ops on WebGPU (`MatMulInteger`, `ConvInteger`, `DynamicQuantizeLinear`).

Consequences (design 4.4 and 13.2):
- DECISION M0-01: CLIPSeg is WASM-only, using `model_uint8.onnx`. Both WebGPU variants are dropped. Section 13.2's "ORT WebGPU for CLIPSeg" is withdrawn. Region masks therefore take about 2 s per phrase on this machine.
- DECISION M0-02: the matcher stays on WASM, as designed. WebGPU is slower for it.
- Depth on WebGPU is allowed only with the uint8 file (section 5). Its GPU memory cost (+1.7 GB) is high, and it is slower than WASM here (4.0 s versus 3.0 s). Recommendation: depth uint8 on WASM by default.

## 4. Item 2: WebLLM (logs `m0-llm-q4f16_1.json`, `m0-llm-q4f32_1.json`, `m0-llm-q4f16_1-lockdown-cacheadd.json`, `m0-llm-q4f16_1-csp-workerNoWasmEval.json`)

`appConfig` used (origin-relative; verbatim in the logs):
```
{ model_list: [{ model: "<origin>/models/Qwen2.5-0.5B-Instruct-q4f16_1-MLC",
                 model_id: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC",
                 model_lib: "<origin>/models/libs/Qwen2-0.5B-Instruct-q4f16_1_cs1k-webgpu.wasm",
                 vram_required_MB: 944.62, low_resource_required: true,
                 overrides: { context_window_size: 4096 } }],
  useIndexedDBCache: false }
```
The engine was created with `CreateWebWorkerMLCEngine` and ran in a dedicated module worker (`web/workers/llm-worker.mjs`, lockdown first).

| | q4f16_1 | q4f32_1 (forced on this f16 GPU) |
|---|---|---|
| Bytes served (weights, tokenizer, config, lib) | 290,875,248 | 290,845,588 |
| Repo size (HF tree, all files) | 289,693,824 | 289,795,065 |
| Cold load from local server | 8216 ms | 7737 ms |
| Warm load (new worker, same profile; 0 shard bytes from the server) | 3456 ms | 1911 ms |
| Schema-valid with `response_format: {type:'json_object', schema}` | 12 / 12 | 12 / 12 |
| Schema-valid without a schema (prompt only) | 0 / 12 | 0 / 12 |
| Median latency per request (constrained) | 14.4 s | 23.1 s |
| First request (includes grammar compile and warm-up) | 71.5 s | 67.3 s |
| Median decode rate | 9.2 tok/s | 5.0 tok/s |
| Peak total private MB (baseline about 905) | 2378 | 2486 |
| GPU process peak / idle MB | 1524 / 590 (+934) | 1668 / 581 (+1087) |
| Renderer peak MB | 735 | 731 |

- Requests: 12 dev-split requests from eval-plan Appendix A (R01, R03, R05, R09, R11, R14, R15, R17, R21, R23, R26, R28), with a short system prompt (not the M9 prompt, no few-shot examples) and a JSON Schema that encodes the EditPlan of design 8.2. Validation used ajv on the same schema.
- Parity of q4f32_1 against q4f16_1: the same intents and the same clarify flag on 10 of 12 requests (R21 and R28 differed). Text was byte-identical on 1 of 12. No accuracy claim is made. For the record, the parses were poor. For example, R14 "it's way too dark" became `contrast_down` with a clarify question in Chinese. This says nothing about the M9 prompt but is an early warning for OD-11.
- The `resolve/main` layout works as served: WebLLM requested `/models/<repo>/resolve/main/{mlc-chat-config.json, tokenizer.json, tensor-cache.json, params_shard_0..7.bin}` and `/models/libs/<lib>.wasm`. It made nothing off-origin: the SW blocked 0 requests, and every path was inside the allowlist. Note that WebLLM 0.2.89 reads `tensor-cache.json`, not `ndarray-cache.json`; both are in the repo.
- Cache Storage names created: `webllm/config` (1 entry), `webllm/wasm` (1), `webllm/model` (10). No IndexedDB was used (`useIndexedDBCache:false`). These are the `cacheNames` for `models/manifest.json` (design 12.2 c).
- WebLLM never sent a Range request (`ranged: 0`). It fetches each shard whole with `Cache.add`.
- Consequence for 11.3: JSON-schema constrained decoding works for both builds, so the "unconstrained with validation" fallback is not needed on this machine. The q4f32_1 build initialises and runs, but only on an f16-capable GPU. Whether it runs on a GPU without `shader-f16` is **not verified**, because no such device was available.

## 5. Item 3: LaMa (logs `m0-lama-wasm.json`, `m0-lama-webgpu.json`, `onnx-info.json`, `m0-lama-compare.json`)

- File: `Carve/LaMa-ONNX/lama_fp32.onnx`, 208,044,816 B, sha256 `1faef530...68d6`, opset 17, producer pytorch, 17,480 nodes.
- Graph inputs: `image` float32 [batch,3,512,512] in 0..1 and `mask` float32 [batch,1,512,512] (1 = fill). Output: `output` float32 [batch,3,"Clipoutput_dim_2","Clipoutput_dim_3"], measured as [1,3,512,512], values 0 to 253.9, which means a **0..255 scale**. Pixels outside the mask are returned unchanged (mean absolute error 0.0 against the input).
- FFT operators: the graph contains **no** `DFT`, `rfft` or other FFT operator. The FourierUnitJIT is lowered to `Einsum` (216 nodes), `MatMul`, `Cos`/`Sin` (144 each) and many `Gather`/`Slice`/`Reshape`. So the question "does WebGPU support its FFT ops" does not apply as asked. The real problem is elsewhere.
- WebGPU: the session builds in 33 to 39 s. ORT's verbose log lists many `Gather`/`Slice` nodes in the FFT blocks as "Candidate for fallback CPU execution". `run()` then aborts with a bare WASM abort code. The debug trace ends inside `/generator/model/model.5/conv1/ffc/convg2g`, right after the first spectral block. **FAIL.**
- WASM (single thread): load 16,997 ms; runs of 26,216, 27,261 and similar ms (4 repetitions, median 27.3 s); renderer peak 1105 MB; total peak 1735 MB.
- DECISION M0-03: object removal runs on WASM only. The UI must state "slow: about 30 s" on this class of machine. 13.2 already permits this ("Object removal on WASM is allowed if it runs within a stated time"). The statement of that time is the owner's call (section 10).

## 6. Item 4: CSP, blob workers, service worker, lockdown, allowlist (logs `m0-csp-sw.json`, plus `netAudit` in every model and LLM log)

- Policy tested: the page was served with the design section 14 policy as an HTTP header (`?csp=page`). Worker scripts were served with `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'` unless stated. Across all runs (ORT WASM and WebGPU, Transformers.js, WebLLM, LaMa) there were **0** CSP violations in the page and in the workers.
- Not tested: the page policy delivered as `<meta>` rather than a header. Its effect on `script-src` and `connect-src` for the page should be identical, but this was not run. M1 should run it.
- `'wasm-unsafe-eval'` is required. Without it, Transformers.js/ORT fails ("no available backend found ... violates ... script-src 'self'") and so does WebLLM ("WebAssembly.instantiate() ... violates"). `'unsafe-eval'` is not needed by any library.
- `blob:` is not needed. With `proxy=false`, no library created a Worker or a `blob:` URL, in the page or in any worker (`workerBehaviour` fields). ORT with `proxy=true` inside a worker also created no worker. `worker-src 'self'` holds without patches. (A `worker-src 'self' blob:` variant also loads, but nothing needs it.)
- Service-worker interception of dedicated-worker requests (layer 1): for each library, the `netAudit` compares server-side paths with SW-seen paths. `notSeenBySW` was empty in every run. That covers ORT `.wasm`, `.onnx`, tokenizer and config JSON (Transformers.js), WebLLM `params_shard_*.bin`, `tensor-cache.json`, `tokenizer.json` and the model-lib `.wasm`, and the worker module scripts themselves.
- Service worker alone (Pages-like: no CSP header on the worker script, lockdown disabled), cross-origin target `http://localhost:<port>/...`, which is the same loopback server under a different origin, so nothing could leave the machine:
  - `fetch`: blocked by the SW, and the page received `uwe-blocked`.
  - XHR: blocked by the SW.
  - **WebSocket: not seen by the SW, and the upgrade request reached the server** (`GET /app/__ws-probe`). This confirms the design's statement that layer 2 or 3 must cover WebSocket.
- Lockdown first (Pages-like), same probes: `fetch` rejects `uwe-blocked`, XHR `open` throws, `WebSocket` throws. The page received all three reports. The server received nothing. `Object.defineProperty(self,'fetch',...)` throws "Cannot redefine property", and assignment throws "read only".
- A worker script served with a CSP header blocks all three even without the lockdown. That is the header-grade behaviour Pages cannot give.
- **Lockdown gap found and fixed (spike only):** WebLLM downloads with `Cache.prototype.add(url)`, which fetches internally without calling `self.fetch`. With the original lockdown, 0 of 12 WebLLM network requests passed through it (the SW still saw all 12). The spike lockdown now also wraps `Cache.prototype.add` and `addAll` as non-writable, non-configurable. With that, 12 of 12 were seen and allowed, and WebLLM loaded and generated normally. Transformers.js/ORT use `fetch` and were seen by the lockdown for every model file, tokenizer and `.wasm` (for example CLIPSeg: model-config/tokenizer 4/4, weights 1/1, ort-wasm 1/1). Static `import` of library modules is seen by the SW but cannot be seen by the lockdown, as design 14 item 3 already says.
- No library read a captured original `fetch`. Every Transformers.js and ORT request appeared in the lockdown log. WebLLM's bypass was a different API (`Cache.add`), not a captured `fetch`.
- net-allowlist: every real URL is `/vendor/transformers/*`, `/vendor/ort/*`, `/vendor/web-llm/index.js`, `/models/<org>/<repo>/...`, `/models/<repo>/resolve/main/...` or `/models/libs/*.wasm`. `outsideAllowlist` was empty in all runs. The spike added `/data/` only for its own test images. The product loads images from file inputs and does not need it.
- Design changes needed (for M1): add `Cache.prototype.add/addAll` to `lockdown.mjs` and its tests (14 layer 3, AC-24). Record the WebSocket result as confirming the layer split. Replace the "cache name override" in 12.2 with the `useCustomCache`/`customCache` mechanism.

## 7. Item 5: q4f16 versus uint8 parity gate (logs `m0-parity.json`, `m0-parity-isolated.json`)

Gate (design 4.5): on 10 images, Spearman of at least 0.95 between uint8 (Node) and q4f16 (browser WebGPU) depth, and mask IoU of at least 0.90 for CLIPSeg at threshold 0.5. The spike used 10 public-domain NOAA images, not UIEB dev images, because UIEB is not on disk. Treat this as a pre-check, not the frozen gate run.

| Comparison | Result | Gate |
|---|---|---|
| Depth q4f16 WebGPU (browser) vs uint8 Node, end to end | Spearman min 0.9129, mean 0.9705 | FAIL |
| Depth q4f16 WebGPU vs uint8 Node, identical input tensors | min 0.9167, mean 0.9693 | FAIL |
| Depth uint8 WASM (browser) vs uint8 Node, identical tensors | min 0.9651, mean 0.9879 | would pass |
| Depth uint8 WebGPU vs uint8 Node, identical tensors | min 0.9649, mean 0.9878 | would pass |
| Depth q4f16 WebGPU vs q4f16 Node | min 0.9884, mean 0.9961 | (same file) |
| CLIPSeg q4f16 WebGPU | does not run | FAIL |
| CLIPSeg uint8 WASM (browser) vs uint8 Node, identical tensors | mean IoU 0.646 (0.688 on masks of at least 1 % area, 28 pairs); logit Pearson min 0.946 | below 0.90 |
| CLIPSeg q4f16 WASM vs uint8 Node, identical tensors | IoU 0.409 | below 0.90 |
| MiniLM browser WASM vs Node | min cosine 0.9999997 | |

- Pearson between depth variants is 0.98 to 0.999. Spearman is lower because large flat water areas reorder ranks under tiny numeric noise. The gate metric is strict for depth maps of open water, but it was registered in advance and is applied as written.
- DECISION M0-04 (design 4.5, applied as written): the product ships the uint8 depth and CLIPSeg files on all backends. The q4f16 files are dropped from the product and the manifest.
- Finding for M7/M8 (owner): even the same uint8 CLIPSeg file disagrees between ORT Web 1.22.0-dev (browser) and onnxruntime-node 1.21.0 (Node CPU) on identical input tensors, with mask IoU 0.65. The likely source is integer-quantisation rounding differences between the two runtimes, but this was not proven. A Node evaluation of CLIPSeg would then not describe what the browser shows. Options: (a) run the CLIPSeg evaluation in headless Edge on the product backend; (b) pin onnxruntime-node to the same ORT version as the web build and re-measure; (c) accept the gap and state it in the README. Depth does not have this problem at the 0.95 level.
- A second source of mismatch is resizing. In Node, Transformers.js resizes with `sharp`; in the browser it uses canvas. The end-to-end results include it, and the isolated rows exclude it. M8 should feed identical tensors.

## 8. Item 6: sharp, licences, training data (files in `spike/licences/`, `spike/logs/npm-ls.txt`, `npm-install.log`)

- `sharp`: **yes**. `@huggingface/transformers@3.8.1` declares hard dependencies on `sharp ^0.34.1` (resolved 0.34.5 with `@img/sharp-win32-x64`), `onnxruntime-node 1.21.0` and `onnxruntime-web 1.22.0-dev.20250409-89f8206ba4`. npm 11 reported that the install scripts of sharp, onnxruntime-node and protobufjs were not run (allow-scripts). Node inference still worked through the prebuilt binaries. `npm audit` reports 3 high-severity advisories (sharp `<=0.35.5-rc.1`, tar `<=8.0.1`) in this dev tree. These are dev-only and never shipped to the browser, but the build should not `npm install` in the app folder. It should vendor the two browser files as fine-print-xray does.
- Transformers.js licence: Apache-2.0, full text at `node_modules/@huggingface/transformers/LICENSE` (11,358 B, sha256 `cfc7749b...3d30`), identical to the GitHub tag 3.8.1 copy and to fine-print-xray's `vendor/transformers/LICENSE`.
- ONNX Runtime Web licence: the npm package `onnxruntime-web` (both 1.22.0-dev and 1.22.0) declares `"license": "MIT"` in `package.json` but **ships no LICENSE file**. Its registry metadata is saved as `spike/licences/npm-onnxruntime-web-1.22.0.json`. Fetching the upstream `microsoft/onnxruntime` LICENSE and ThirdPartyNotices from GitHub returned 404 from this machine on every ref tried (the repository page also returned 404 through the fetcher). fine-print-xray's `vendor/ort/LICENSE` is a hand-written MIT text, not a copy of upstream. **The exact upstream text is unverified.** M1 must fetch `LICENSE` and `ThirdPartyNotices.txt` from the onnxruntime repository at commit `89f8206ba4f1c22c39e0297fb55272e8ce8cd7d0` (from `onnxruntime-web/__commit.txt`) before shipping.
- WebLLM licence: Apache-2.0, `node_modules/@mlc-ai/web-llm/LICENSE` (11,726 B, sha256 `87935f33...d0ab`). Dependencies: `@mlc-ai/web-runtime 0.28.0-dev2`, `@mlc-ai/web-tokenizers ^0.1.6`, `@mlc-ai/web-xgrammar 0.1.27`, `loglevel`. Their licences were not read.
- Places2 (LaMa training data), from the official download page (live site refused connections; read from the Internet Archive snapshot of 2019-12-19, `web.archive.org/web/2019/http://places2.csail.mit.edu/download.html`): "Terms of use: by downloading the image data you agree to the following terms: You will use the data only for non-commercial research and educational purposes. You will NOT distribute the above images. Massachusetts Institute of Technology makes no representations or warranties ... You accept full responsibility for your use of the data and shall defend and indemnify Massachusetts Institute of Technology ...". The 2024 snapshot says the legacy dataset now needs a request form. The Places365 GitHub README says "The pretrained places-CNN models can be used under the Creative Common License (Attribution CC BY) ... The copyright of all the images belongs to the image owners." The LaMa repository (`advimman/lama`, LICENSE Apache-2.0) and the Carve and `smartywu/big-lama` cards state Apache-2.0 for the weights. The terms restrict the images, not models trained on them, and do not mention derived weights. **This is a legal judgement for the owner (section 10), not a verified permission.**
- CLIPSeg: the `CIDAS/clipseg-rd64-refined` card states Apache-2.0, and `timojl/clipseg` code is MIT. Training data is PhraseCut, built on Visual Genome. The PhraseCut README states no licence of its own. Visual Genome's licence was not read. Unverified.
- Depth Anything V2 Small: the card states Apache-2.0 and "trained from 595K synthetic labeled images and 62M+ real unlabeled images". The repo README says the Small model is Apache-2.0 and Base/Large/Giant are CC-BY-NC-4.0. The individual training sets' terms were not read. Unverified.
- all-MiniLM-L6-v2: Apache-2.0 (card). Training sets are listed on the card; their terms were not read.
- Qwen2.5-0.5B-Instruct: `LICENSE` is Apache-2.0 (saved). The MLC repo card names no licence.

## 9. Items 7 and 8: Range and datasets (log `m0-range.json`)

- Range on: `bytes=0-8388607` gives 206 with `Content-Range: bytes 0-8388607/19126267`, `Accept-Ranges: bytes`, correct bytes. An open-ended tail gives 206. Out of range gives 416 `bytes */19126267`. Three 8 MB chunks reassemble to the file's sha256 `eca72971...bf1e`.
- Range off: every ranged request gives 200 with the whole body (19,126,267 B), no `Accept-Ranges`. The part-granularity fallback of 12.2 applies.
- From a service-worker-controlled page, the Range header passes through the SW unchanged (SW saw `bytes=0-1023`, server answered 206 or 200 by mode). The server bound to `127.0.0.1` in every run (checked in code and asserted at start).
- GitHub Pages Range behaviour is not checked (needs the first owner push).
- UIEB, read on 2026-12-07 at https://li-chongyi.github.io/proj_benchmark.html. The page states 950 images (890 with references, 60 challenging; about 630 MB raw and about 786 MB references), "The UIEBD dataset is for non-commercial use only", "This UIEB dataset is used only for academic purposes. The re-distribution of this dataset is forbidden!!! Here is the one and only download port". Downloads are Google Drive and Baidu links for Raws, References and the Challenging Set, with passwords listed on the page. Nothing was downloaded.
- EUVP: the live page `irvlab.cs.umn.edu/resources/euvp-dataset` returned HTTP 403. The archived copy (2023-12-11) describes the paired and unpaired sets but **states no licence**. The FUnIE-GAN code repository is MIT, which covers the code, not the data. EUVP licence: unverified. Do not use EUVP until the owner gets a written licence.

## 10. DECISION notes for the owner

None of these change user-visible scope beyond what design 4.4, 4.5 and 13.2 already prescribe. Each needs the owner's acknowledgement.
- M0-01 CLIPSeg: WebGPU dropped (q4f16 cannot create a session; uint8 gives wrong output). uint8 WASM only. Region masks take about 2 s per phrase and about 1 GB renderer memory on this machine.
- M0-02 Matcher: WASM only (as designed).
- M0-03 LaMa: WebGPU dropped (`run()` aborts). WASM only, about 27 s per 512 x 512 fill.
- M0-04 Parity gate failed for depth and CLIPSeg. The product ships the uint8 files on all backends (design 4.5 as written). Depth: WASM by default.
- M0-05 Memory: every measured peak exceeds its planning ceiling in 13.3. Per 13.3 the build agent does not raise the numbers; the owner amends NFR-02 or drops features before M8. Measured (renderer peak, GPU-process increase): matcher 305 MB versus 150; depth uint8 WASM 562 MB versus 300; CLIPSeg uint8 WASM 975 MB versus 500; LLM f16 renderer 735 MB plus GPU +934 MB versus "near 1 GB GPU"; LaMa WASM 1105 MB versus 800. These are process-level figures including the page (about 30 to 40 MB) and ORT's grow-only WASM heap.
- M0-06 Lockdown must also wrap `Cache.prototype.add/addAll` (WebLLM bypass found in M0).
- M0-07 Transformers.js cache naming needs `useCustomCache` (3.8.1 has no cache-name setting).
- M0-08 The CLIPSeg Node-versus-browser disagreement (IoU 0.65 for the same file) affects how M8 evaluates CLIPSeg (section 7).
- M0-09 LaMa training-data terms (Places2: non-commercial research and education, no image distribution). The owner decides whether to host the Apache-2.0 weights.

## 11. Recommended changes to open decisions

- **OD-02 (models)**: approve with these changes. MiniLM q8 (WASM). Depth `model_uint8.onnx` (WASM). CLIPSeg `model_uint8.onnx` (WASM only). Qwen2.5-0.5B q4f16_1 (WebGPU). LaMa `lama_fp32.onnx` (WASM only, pending M0-09). Remove the q4f16 ONNX variants from the product. The eval/product file is the same uint8 file, which removes the "variant not benchmarked" problem for depth. For CLIPSeg, see M0-08.
- **OD-03 (Standard budget)**: keep (b), per-model opt-ins, with sizes restated for the uint8 files. Matcher 23.7 MB plus depth 27.3 MB = about 51 MB. Regions (CLIPSeg) is a 140.4 MB add-on, served bytes including tokenizer. That totals about 191 MB, with a "slow, about 2 s per region" label and a memory warning.
- **OD-04 (hosting)**: B remains workable. Product bytes: about 23.7 + 27.3 + 140.4 + 290.9 (LLM f16 incl. lib) + 208.0 = about 690 MB for one LLM build, and about 981 MB with both builds, at the 1 GB soft limit. Split CLIPSeg (138 MB, 3 parts) and LaMa (208 MB, 4 parts) into 64 MB parts. WebLLM shards (largest 68.1 MB) are under 100 MB. Neither library sends Range requests, so resumable download is the manager's job (as designed). Pages Range behaviour is still to be checked after the first push.
- **OD-11 (0.5B or 1.5B)**: keep 0.5B as default. Schema decoding guarantees valid JSON, but the intents on 12 dev requests looked poor with a minimal prompt (no accuracy claim). Expect to need the 1.5B evaluation in M9. Because 1.5B (about 880 MB) cannot fit in repo B together with everything else, choosing 1.5B means dropping the f32 build and probably moving the LLM to option C (a named third-party host), which the owner would have to accept.
- **OD-13 (multi-threaded WASM)**: still not in version 1, but the case for it is now stronger. Every heavy model ends up on single-thread WASM: CLIPSeg 2.1 s per phrase, depth 3.0 s, LaMa about 27 s. Recommend revisiting after M8 with the owner's view on the 27 s LaMa time. It is the only change that would cut those times without a GPU path.
- **OD-17 (both LLM builds)**: the forced q4f32_1 build runs, gives schema-valid output 12/12, and matches f16 intents on 10/12. That was on an f16-capable GPU; no GPU without `shader-f16` was available. The decision rule was "if the f32 build runs, choose (a)". The evidence only partly meets it, and hosting both brings repo B to about 981 MB. Recommend (b) for version 1: host f16 only and mark Wide unavailable without `shader-f16`. Move to (a) only after a test on a real no-f16 device and if the owner accepts the near-zero repo headroom.
- **OD-18 (`blob:` workers)**: not needed. No library creates `blob:` workers with the design settings (`proxy=false`), so keep `worker-src 'self'` and add nothing. Neither (a) nor (b) is required. The real gap M0 found is `Cache.add` (M0-06), not `blob:`. The stronger blob-wrapped worker route (layer 4) remains optional and is not recommended.

## 12. What was not verified

- A GPU without `shader-f16`, any non-Intel GPU, Firefox, Safari, and headed (non-headless) browsers.
- The meta-tag (rather than header) form of the page CSP.
- GitHub Pages Range and MIME behaviour.
- Root causes of the ORT WebGPU failures (CLIPSeg q4f16 session, CLIPSeg uint8 numerics, LaMa run).
- The exact upstream ONNX Runtime licence text.
- The licences of Visual Genome/PhraseCut, the Depth Anything V2 training sets, and EUVP.
- The parity gate on UIEB dev images (only 10 public-domain NOAA images were used).
- Per-worker JS heap (process-level memory only).
- The npm install transfer size.

## 13. Files

- Spike code (committed): `spike/fetch-models.cjs`, `fetch-images.cjs`, `fetch-licences.cjs`, `run-models.cjs`, `parity.cjs`, `parity-isolate.cjs`, `run-ort-probe.cjs`, `dbg-clipseg.cjs`, `run-lama.cjs`, `run-llm.cjs`, `run-csp.cjs`, `run-range.cjs`, `smoke.cjs`, `make-montage.cjs`, `lib/{server,browser,harness,mem,onnx-info}.cjs`, `web/{index.html,page.mjs,sw.js}`, `web/workers/{lockdown,instr,tf-worker,lama-worker,llm-worker}.mjs`, `package.json`, `package-lock.json`.
- Evidence (committed): `spike/logs/*.json`, `*.txt`, `downloads.jsonl`, `images-manifest.json`, `onnx-info.json`, `npm-ls.txt`, `npm-audit.txt`; `spike/licences/*`; `docs/m0-montage.png`, `docs/m0-lama.png` (NOAA public-domain source image).
- Not committed (git-ignored): `spike/models/` (1,126,346,330 B of weights, configs and tokenizers; sha256 per file in `downloads.jsonl`), `spike/data/images/`, `spike/node_modules/`. Temporary outputs (`spike/tmp/`) and browser profiles were deleted.

Model weight files (sha256 from the downloaded bytes):

| File | Bytes | sha256 |
|---|---|---|
| Xenova/all-MiniLM-L6-v2/onnx/model_quantized.onnx | 22,972,370 | afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1 |
| onnx-community/depth-anything-v2-small/onnx/model_q4f16.onnx | 19,126,267 | eca72971aea64216d767c70c534160de53b5435b588d362bac6dbd5a73f9bf1e |
| onnx-community/depth-anything-v2-small/onnx/model_uint8.onnx | 27,258,801 | fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d |
| Xenova/clipseg-rd64-refined/onnx/model_q4f16.onnx | 115,520,184 | 6e6fe5ca21b0393f57ab3ee955311f07443c219314d85e378473c98e0f7dec6d |
| Xenova/clipseg-rd64-refined/onnx/model_uint8.onnx | 138,145,412 | ddbb836e96a8ad6f17035001a9d44e75fc03523a131c9b129dea74226854d4c5 |
| Carve/LaMa-ONNX/lama_fp32.onnx | 208,044,816 | 1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6 |
| Qwen2.5-0.5B-Instruct-q4f16_1-MLC (18 files) | 289,693,824 | per shard in downloads.jsonl (shard 0: 9f309954...58d5) |
| Qwen2.5-0.5B-Instruct-q4f32_1-MLC (18 files) | 289,795,065 | per shard in downloads.jsonl (shard 0: cb329fab...5b55) |
| libs/Qwen2-0.5B-Instruct-q4f16_1_cs1k-webgpu.wasm | 5,742,843 | 2a203aa9280044fd4b6d279c2c8bf3ef11e9e450435b973ef494e5d461e4f2dd |
| libs/Qwen2-0.5B-Instruct-q4f32_1_cs1k-webgpu.wasm | 5,713,183 | 6ba8b8f85be2e86f7ca16454d199bfc83e672ec010f4f6e265240c22505f5829 |

All byte sizes match the Hugging Face tree API sizes quoted in design 4.1.

