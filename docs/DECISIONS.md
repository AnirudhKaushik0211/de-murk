# Decisions

Decisions that change or sharpen the approved design (`.agents/tasks/underwater-enhancer/design.md`, which is not rewritten). Newest sections last.

## From the M0 spike (evidence: `docs/SPIKE-REPORT.md`, logs in `spike/logs/`)

- **M0-01 CLIPSeg is WASM only, `model_uint8.onnx`.** On WebGPU the q4f16 file fails to create a session and the uint8 file runs but gives wrong output (Pearson 0.02, mask IoU 0.04 against the CPU result).
- **M0-02 LaMa is WASM only, `lama_fp32.onnx`.** On WebGPU the session builds with CPU-fallback nodes and then `run()` aborts.
- **M0-03 The uint8 files are the shipped variants for depth and CLIPSeg.** The q4f16 depth file fails the parity gate of design 4.5: Spearman min 0.913 over 10 images against a gate of 0.95. CLIPSeg q4f16 cannot run on WebGPU, so its gate also fails. No benchmark claim is made about a variant that was not benchmarked.
- **M0-04 CPU latency and memory are high for the heavy models.** LaMa takes about 27 s per 512 x 512 image, CLIPSeg about 17 s for 6 prompts (2.1 s for one), and peak renderer memory reaches about 1.1 GB for LaMa and 0.98 GB for CLIPSeg. The M8 and M9 UI must show progress, allow cancel, and state the cost before use; NFR-02 ceilings are to be amended by the owner at M9 (design 13.3).
- **M0-05 LaMa's training data (Places2) is "non-commercial research and educational purposes".** The generative mode therefore needs a licence note in the README and in the Wide consent dialog (M9, M10). Nothing ships in this batch.
- **M0-06 The worker lockdown wraps `Cache.prototype.add` and `addAll`.** WebLLM downloads shards through `Cache.add(url)`, which never calls `self.fetch`, so the original lockdown saw 0 of 12 requests. With the wrap, 12 of 12 were seen. Implemented in `src/workers/lockdown.mjs` with tests in `test/lockdown.test.mjs`.
- **M0-07 No `blob:` is needed anywhere in the CSP.** `script-src 'self' 'wasm-unsafe-eval'` is required and enough for ORT Web, Transformers.js and WebLLM. `unsafe-eval` is not needed.
- **M0-08 Transformers.js hard-codes the cache name `transformers-cache`.** Use `env.useCustomCache` with `uwe-models-v1` (M8).

## Owner decisions applied in this batch

- Working name is Resurface. The visible product name is one constant, `PRODUCT_NAME` in `src/ui/strings.mjs`. Folder and package name stay `underwater-enhancer`.
- Licence: MIT (`LICENSE`).
- Commit identity: AnirudhKaushik0211 with the GitHub noreply address. Agents never push.

## Batch 1 (M1 to M3) design clarifications

- **B1-01 `sw.js` lives at the site root, not in `src/`.** A service worker's scope is its own directory, and `src/sw.js` could not control the page. It imports `src/net-allowlist.mjs` as a module worker (`register(..., {type: 'module'})`).
- **B1-02 Page CSP has `img-src 'self'` only.** Design 14 lists `blob:` and `data:`. The preview is a canvas and files are decoded with `createImageBitmap(file)`, so neither is needed. Export uses an anchor download from a Blob. The CSP string lives in `src/csp.mjs`; `index.html` must carry the same string (checked by `build.mjs` and a test).
- **B1-03 Local hosting is at the origin root.** In that case the allowlist covers the whole origin. For project-path hosting on GitHub Pages the same code restricts to the app path (tested with a table of subpath cases).
- **B1-04 LITE does not use the guided filter.** The design lists `guided.mjs` in the pipeline folder but not in the M2 scope. The dehaze transmission map is computed on the 512 px analysis proxy and bilinearly upsampled, with no refinement. A consequence is that tiled and whole-image renders are identical (no halo needed). The guided filter arrives with the milestones that need it.
- **B1-05 Export always strips metadata.** The image is re-encoded from a canvas, so EXIF, XMP and ICC data are not carried over (OD-12). A "keep metadata" option is not offered because the canvas route cannot honour it.
- **B1-06 The UI never uses the words "AI", "chat", "model" or "language layer"** (AC-31). LITE is described as "image processing with fixed filters" in the UI. Docs may say it is not AI.

- **B1-07 Auto-correct constants were tuned on synthetic development seeds only (1000 to 1039), then fixed.** The acceptance tests use other seeds (5000 and up for AC-07, 7000 and up for AC-10). Changes from the design's starting values: white-balance strength 1.0 (design 0.8), channel stretch strength 0.5 with clip 1 percent (design: 0.5 percent clip, strength unstated), dehaze gain 0.1 of the haze estimate (design: capped at 0.7, gain unstated). On the first untuned run with the design's values the dehaze step made the synthetic result worse (grey patches mean dE 8.7, 31 of 40 cases above the 40 percent cut), because the synthetic charts have no open-water background for the dark-channel estimate to find. This is a limit of the synthetic set. The real value of the dehaze gain must come from the benchmark development split in M7, and the Auto-correct claim for real photos is not made from these tests.
- **B1-08 Attenuation ratios remove a veil estimate.** The design (7.2) names the trimmed channel means and 99th percentiles. The estimate subtracts the mean of the darkest 2 percent of pixels per channel before taking R/G and B/G, because backscatter adds a same-coloured veil that is not attenuation. The truth in AC-10 is the mean direct transmission ratio t_R / t_G over the depth field; the cast-hue truth is the Lab hue of the forward model applied to a perfectly neutral scene with the same depth field and background light. Scenes are built so the gray-world assumption holds exactly.
- **B1-09 Reading of the AC-07 thresholds.** "Reduces mean CIEDE2000 by at least 40 percent" is tested as: the pooled mean error after is at most 0.6 times the pooled mean before, and at least 90 percent of cases individually achieve it. "Grey patches within 6" is tested on all six grey patches of the chart (including the near-black one) as the per-case mean of the six patches, in at least 90 percent of cases and on average. Thresholds were written in the test file before the filters.
- **B1-10 Auto-correct does not use depth or regions; `buildPlan` rejects states with regions, `colour_match` or `use_depth` with `E_NOT_IMPLEMENTED`** until M4, M5 and M8 add them. The generated-pixel provenance map of design 10 is not allocated in LITE yet (every pixel comes from the source by construction); it arrives with the change report in M4.
