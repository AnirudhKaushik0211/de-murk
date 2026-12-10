# De-murk
A private, on-device, reversible underwater photo editor. Your photo stays in the browser tab, every change is a fixed, visible filter that you can move and undo, and a change report says what happened. It is a static web page with no server and no account.

**What a pre-registered benchmark found.** The tool was tested against the published UIEB benchmark with the gates and the split committed before any photo was processed. Most answers were no, and they are reported as found:
- **G1, auto-correct.** The Lite auto-correct did not beat a generic auto-enhance (G1): "On UIEB, underwater-specific correction was not better than a generic auto-enhance against the references." Median CIEDE2000 improvement -0.87 (95 % interval -1.16 to -0.62), win rate 39.7 % of 642 held-out photos.
- **G2, depth.** "Monocular depth did not improve colour correction on underwater images." Median change 0.00; depth changed the output on 20 of 642 photos. The depth model was removed from the product.
- **G3, intended edits.** "Applying the user's intended edit after auto-correct did not move colour toward the references." 1 of 17 request groups met the condition; 9 were needed.
- **G4, request understanding.** Request understanding did not beat simple rules. On 30 held-out requests the fixed rules and the Standard matcher have identical counts (A+B exact 9 of 15 and 9 of 15, wrong actions 10 of 21 and 10 of 21), and the language model was behind both (4 of 15 and 16 of 21). "Each sub-condition is reported separately and failure of any is stated": none of the three conditions was met at any level.
- **G5, matcher against language model (descriptive).** d = -2: "no difference detected between the 23 MB matcher and the 290 MB language model on these 14 requests" (matcher 4 of 14, language model 2 of 14). The language model was removed from the product.

So the value of this tool is transparency, control and privacy. It makes no accuracy claim and no claim that AI makes photos better. The numbers are on the results page of the app (`results.html`) and in `docs/EVAL-REPORT.md`; the UIEB reference images are the best existing output among 12 methods, not ground truth, and the benchmark says nothing about real users.

**The first screen.** The page opens on a sample underwater photo (a public-domain NOAA photograph of a diver over a reef with orange sponges, `data/samples/ATTRIBUTION.md`) with the phrase box in front, a line saying that edits run on this device, and three one-click examples:
- **Less green water** runs at once with no download: the phrase box moves the fixed colour filters, and the change report below the examples lists what moved. On this blue-green sample the cast moves towards blue.
- **Select the orange sponge** needs the Regions download (164.3 MB with its runtime the first time). The consent dialog shows the size and nothing is fetched until you agree. Regions is asked for "orange sponge" and proposes a rough mask; no pixel changes until you use it. (The plan was "Select the fish". On the public-domain photos tried, Regions found no usable fish mask in a photo whose diver was also small enough for one fill, so the example was changed to what this sample contains; see `docs/DECISIONS.md` M11-02.)
- **Remove the diver** needs Regions and object removal (372.7 MB the first time, after the same consent dialog). Regions is asked for "scuba diver", then the generative confirmation dialog opens. New pixels are made up only after you confirm, and they are hatched on the preview and listed in the report.

"Use your own photo" (or dropping a file on the preview) replaces the sample at any time. The sliders sit in the **Adjust** panel, closed by default (the browser remembers whether you left it open); masks, reference match, looks, sets and the water-colour estimate are under **Advanced**. The header links to the results page: "What we measured, and what didn't work".

![The first screen: the sample photo, the phrase box and the three examples](docs/screenshots/m11-1400-landing.png)

## Levels
- **Lite** (default, nothing to download). Image processing with fixed filters: red recovery, white balance, channel stretch, dehaze, exposure, contrast and saturation. Auto-correct picks starting values from the photo and moves the sliders so that you can take over. A phrase box reads simple requests with fixed rules ("less green", "a bit more contrast") and moves the same sliders. Masks, region edits, a reference match, saved looks, photo sets and a change report are all Lite. Lite is not AI.
- **Standard** (optional downloads, each chosen separately after a consent dialog that shows the exact size). The request matcher (23.7 MB) understands more phrasings and asks instead of refusing on vague requests. Regions by name (141.8 MB, CLIPSeg) proposes a rough mask for a named subject such as "the diver"; you see it, edit it and only then apply an edit to it. Neither is measured to make colour correction better, and neither is needed for it. The models only suggest; the fixed filters make every pixel change.
- **Object removal** (optional download, 208.0 MB, off by default). A clearly labelled generative mode: it makes up new pixels where you remove an object. The new area is hatched on the preview, listed in the change report, and the exported file name ends in `-generative`. "Undo all generated fills" and "Show original" bring the photo back. The pixels are plausible, not true, and are not suitable for evidence or scientific use. The weights come from a model trained on Places2, whose terms allow non-commercial research and education use only (see `docs/THIRD-PARTY-LICENCES.md`).

Evaluated and removed: the depth model (G2) and the on-device language model (G4, G5). Their code, prompts and results stay in the repository (`src/pipeline/depth.mjs`, `src/lang/llm-prompt.mjs`, `eval/records/`) as documented negative results; the product neither offers nor hosts them (`docs/DECISIONS.md` M10-01 and M10-02).

## Run it locally
Requires Node 22 or newer. No install step is needed to run the page: nothing is bundled and there are no runtime dependencies. `npm install` adds the test-only packages (`pngjs`, `jpeg-js`, `axe-core`, and the packages the evaluation harness uses).
```
node scripts/serve.mjs          # http://127.0.0.1:8080/  (loopback only, no host option)
node --test test/*.test.mjs     # unit tests
node scripts/check-imports.mjs  # import-graph and lockdown-first lint
node scripts/build.mjs          # writes dist/ (with an offline file list) and scans it
node scripts/smoke.mjs          # headless Edge or Chrome checks, screenshots in docs/screenshots/
node scripts/smoke-m10.mjs      # offline shell, CSP, results page, accessibility scan
node scripts/smoke-m11.mjs      # the landing: sample, examples, consent first, Adjust panel (add --with-models to run the model examples)
```
The model files are not in the repository. To try the optional downloads locally, put them in a `models/` folder (git-ignored; layout `<repo>/<file>`, see `models/README.md`) and run `node scripts/split-models.mjs` once to write the 64 MB parts that the manifest lists.

## Privacy and network
The page policy allows only same-origin loads: `script-src 'self' 'wasm-unsafe-eval'` and `connect-src 'self'`, with no inline script and no third-party host. Because a meta policy does not cover workers, a service worker answers any request outside the app's own origin and path with a network error, and the worker lockdown refuses foreign `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `importScripts` and `Cache.add` or `addAll` calls. Browser checks record zero off-origin requests. Exports are re-encoded from a canvas, so EXIF and other metadata are removed. Photos, masks and reports are never stored; the browser keeps only the app files and the model files you chose to download, in Cache Storage names that start with `uwe-`.

After the first visit the page also works offline: a service worker keeps the app files (about 1 MB) and answers them from the cache. Downloaded models work offline too.

## What was tested, and what was not
- Tested: headless Microsoft Edge 158 on one Windows machine (Core Ultra 5 235U, integrated graphics) for every flow in this README (`docs/verification/`); Chrome for the Lite flows. Not tested: Firefox, Safari, phones.
- Memory of the optional models while they run, measured on that machine: the matcher about 0.5 to 0.6 GB, Regions about 1.2 to 1.4 GB, object removal about 1.1 GB. Other devices differ. Measured limits are in `docs/DECISIONS.md` (M8-12, M9).
- Masks are rough. They were not scored, and there is no accuracy number for them.
- The accessibility scan (axe-core) found no serious or critical violation on the main states; a manual keyboard-only walkthrough was not done.

## Data use
Lite downloads nothing beyond the page. The optional parts add: matcher with its runtime 46.2 MB, Regions with the runtime 164.3 MB, object removal with its runtimes 230.9 MB, all of them 396.4 MB. Details and what development downloaded: `docs/DATA-USAGE.md`.

## Licences
This project: MIT (`LICENSE`). Bundled libraries (Transformers.js with ONNX Runtime Web, the ONNX Runtime Web loader), the three hosted models (the all-MiniLM-L6-v2 matcher, CLIPSeg, LaMa), the test-only packages and the data terms (UIEB is never redistributed; no UIEB image is in this repository) are listed with their licences and redistribution notes in `docs/THIRD-PARTY-LICENCES.md`. The claims made about the project and their evidence: `docs/CLAIMS-LEDGER.md`. Before publishing: `docs/PUBLISH-CHECKLIST.md`.

## Layout
- `index.html`, `results.html`, `css/`, `sw.js`: the page, the results page and the service worker (network gate and offline shell).
- `src/core`: colour maths, statistics, edit-state schema, errors. `src/pipeline`: analysis and filters. `src/workers`: lockdown and the pipeline worker. `src/ui`: page code. `src/lang`, `src/ai`, `src/models`, `src/generative`: the phrase box, the optional model clients and the model manager. All of `core` and `pipeline` is free of browser APIs, so Node tests run the same code. The product name is the constant `PRODUCT_NAME` in `src/ui/strings.mjs`; `src/hosting.mjs` names the folder of the model files.
- `scripts/`: server, build, manifest and split tools, scans, browser checks. `test/`: Node tests. `eval/`: the evaluation harness and its records. `data/`: the samples (a synthetic chart and one public-domain NOAA photograph, see `data/samples/ATTRIBUTION.md`) and `results.json`.
- `docs/`: decisions, evaluation report, data usage, claims ledger, third-party licences, publish checklist, spike report, screenshots and verification records. `spike/`: M0 feasibility code, not product code.
- The design, requirements and evaluation plan live in a planning folder next to this repository and are not part of it.

## Evaluation harness (eval/)
The evaluation compares the Lite auto-correct with baselines on the UIEB benchmark under a pre-registered protocol (the plan is kept in a planning folder next to the repository; its gates are in `eval/gates.json`). The images are not part of this repository and must never be added (UIEB terms: non-commercial academic use, no re-distribution); only identifiers, per-image numbers and aggregates are committed, and `.gitignore`, `scripts/precommit-scan.mjs`, the test suite and the runner reject image files under `eval/`. Put the dataset in `.datasets/uieb/` next to the repository (or set `UIEB_DIR`; the dataset is never inside the repository), then:
```
npm install                                         # dev-only: pngjs, jpeg-js
node eval/precheck.mjs                              # counts, formats, dimension distribution (headers only)
node eval/run-images.mjs --split dev                # development run (may be repeated; every run is a new record)
node eval/run-parse.mjs --split dev                 # Lite rule phrase box on the 30 dev requests
node eval/run-images.mjs --split heldout --decision HO-1   # ONE run per decision; refused if a record exists
node eval/make-report.mjs --readme                  # docs/EVAL-REPORT.md, eval/published/summary.json, the section below
node scripts/verify-records.mjs                     # re-checks the hash chain of eval/records/
```
Data sources, licence terms, archive hashes and the metric papers: `eval/DATA-SOURCES.md`. Tuning procedure: `eval/TUNING-PROTOCOL.md`.

<!-- eval-results:start -->
## Evaluation results (UIEB benchmark)

How it was tested, in four sentences: the 890 UIEB raw images with references were split by a hash of their identifier into a development part (about 28 %) used for tuning and a held-out part (about 72 %) used once; the gates and the split were committed before any image was processed; each held-out decision was run exactly once and its record is never edited; and the result is reported whichever way it falls.

The UIEB reference images are the best existing output among 12 enhancement methods (chosen by 50 volunteers), not ground truth. Every number below measures closeness to those references. This evaluation says nothing about real users.

Held-out images: 642. Lower dE00 (CIEDE2000) is closer to the reference.

| Arm | Median dE00 | Mean dE00 | Mean PSNR (dB) | Mean SSIM |
|---|---|---|---|---|
| No change | 14.33 | 14.98 | 19.17 | 0.844 |
| Generic auto-enhance | 7.72 | 9.22 | 22.69 | 0.930 |
| Gray-world white balance | 13.68 | 14.01 | 18.81 | 0.835 |
| Lite auto-correct | 9.24 | 10.03 | 21.75 | 0.907 |
| Oracle (sees the reference, 5 parameters; not achievable) | 7.87 | 8.41 | 22.57 | 0.877 |

**Gate G1: fail.** Lite versus generic auto-enhance: median dE00 improvement -0.87 (95 % interval -1.16 to -0.62), win rate 39.7 %, median PSNR difference -0.85 dB. Pre-registered pass: improvement at least 1.0, interval above 0, win rate at least 55 %, PSNR not worse by more than 0.5 dB.

On UIEB, underwater-specific correction was not better than a generic auto-enhance against the references.

Headroom (G6, descriptive): Lite closes 75.4 % of the gap between no change and the oracle, by means.

No-reference scores (G7, descriptive): UCIQE and UIQM put the no-change image above Lite on 7.3 % of images (either metric); Kendall tau-b with the dE00 ordering over four arms: UCIQE 0.67, UIQM 1.00.

**Gate G2 (on-device depth model, Standard level): fail.** Lite plus depth versus Lite: median dE00 improvement 0.00 (95 % interval 0.00 to 0.00), mean 0.005; depth was used on 3.1 % of 642 held-out images. Pre-registered pass: improvement at least 0.3, interval above 0, at most 5 % of images worse by more than 3.

Monocular depth did not improve colour correction on underwater images.

**Gate G3 (value of the intended edit): fail.** Applying each request's expected edit after Lite auto-correct (the gold plan, no request layer) improved median dE00 by at least 0.5 with an interval above 0 in 1 of 17 held-out request groups (9 needed).

Applying the user's intended edit after auto-correct did not move colour toward the references.

**Gate G4 (parse quality on 30 held-out requests): fail.**

| Pooled group | Rule phrase box (not AI) | Standard matcher (23 MB) | Wide language model (290 MB) |
|---|---|---|---|
| A+B exact | 9 of 15 | 9 of 15 | 4 of 15 |
| B+C exact | 4 of 14 | 4 of 14 | 2 of 14 |
| A+B+C wrong action | 10 of 21 | 10 of 21 | 16 of 21 |
| D+E no edit executed | 7 of 9 | 7 of 9 | 5 of 9 |

- (i) Standard 9 of 15 against the rule phrase box 9 of 15 exact on A+B: difference 0; not met (at least 3 required).
- (ii) lite: no edit executed on 7 of 9 non-actionable requests (D+E); not met (at least 8 of 9 required).
- (ii) standard: no edit executed on 7 of 9 non-actionable requests (D+E); not met (at least 8 of 9 required).
- (ii) wide: no edit executed on 5 of 9 non-actionable requests (D+E); not met (at least 8 of 9 required).
- (iii) standard: 10 wrong actions of 21 actionable requests (A+B+C); not met (at most 2 allowed).
- (iii) wide: 16 wrong actions of 21 actionable requests (A+B+C); not met (at most 2 allowed).
- Standard against the rule phrase box on A+B: not distinguishable. Wide against Standard on A+B: behind.

**G5 (matcher versus language model on the 14 loose and compound held-out requests, descriptive): d = -2.** No difference detected between the 23 MB matcher and the 290 MB language model on these 14 requests (Wide 2 of 14, Standard 4 of 14). Wide results apply to the 16-bit build only.

What this does not show: no real-user effect, one dataset, one machine, references that are not ground truth, UCIQE and UIQM from our own port that is not cross-validated, constants tuned on the development part, and a request set of 60 written requests (30 held out), so the parse intervals are wide. Full tables, tuning history and records: `docs/EVAL-REPORT.md` and `eval/records/`.
<!-- eval-results:end -->

## Verification results
Browser check records are in `docs/verification/` (`m8-smoke-edge.json`, `m9-smoke-edge.json`, `m10-smoke-edge.json`, and the earlier batch records) with screenshots in `docs/screenshots/` (synthetic images only).
