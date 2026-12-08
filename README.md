# underwater-enhancer (working name: Resurface)

A static, client-only web page that corrects the colour cast of underwater photos. The LITE level is image processing with fixed filters. It is not an AI feature, needs no download and makes no network request beyond same-origin static files. Photos never leave the browser tab.

Status: milestones M1 to M9 of the approved design in `.agents/tasks/underwater-enhancer/`: Lite, the optional Standard downloads (matcher, depth, text-prompted masks) and the optional Wide downloads (an on-device language model for the phrase box and a separate generative object-removal mode).

Memory of the Wide downloads on the reference machine (Core Ultra 5 235U, headless Edge, each model alone): the language model takes about 0.7 GB in the browser tab plus graphics memory of typically about 940 to 1,000 MB (worst seen about 1,410 MB); object removal takes about 1.1 GB. See `docs/DECISIONS.md` M9-01 and `docs/DATA-USAGE.md`.

## Run it

Requires Node 22 or newer. No install step: nothing is bundled and there are no runtime dependencies.

```
node scripts/serve.mjs          # http://127.0.0.1:8080/  (loopback only, no host option)
node --test test/*.test.mjs     # unit tests
node scripts/check-imports.mjs  # import-graph and lockdown-first lint
node scripts/build.mjs          # writes dist/ and scans it
node scripts/smoke.mjs          # headless Edge or Chrome check, screenshots in docs/screenshots/
```

## Layout

- `index.html`, `css/`, `sw.js`: the page and its service worker (network gate).
- `src/core`: colour maths, statistics, edit-state schema, errors. `src/pipeline`: analysis and filters. `src/workers`: lockdown and the pipeline worker. `src/ui`: page code. All of `core` and `pipeline` is free of browser APIs, so Node tests run the same code.
- `scripts/`: server, build, vendoring, import check, smoke test. `test/`: Node tests.
- `docs/`: decisions, spike report, screenshots. `spike/`: M0 feasibility code, not product code.

## Evaluation harness (eval/)
The evaluation compares the Lite auto-correct with baselines on the UIEB benchmark under a pre-registered protocol (`.agents/tasks/underwater-enhancer/eval-plan.md`; gates in `eval/gates.json`). The images are not part of this repository and must never be added (UIEB terms: non-commercial academic use, no re-distribution); only identifiers, per-image numbers and aggregates are committed, and `.gitignore`, `scripts/precommit-scan.mjs`, the test suite and the runner reject image files under `eval/`. Put the dataset in `.datasets/uieb/` next to the repository (or set `UIEB_DIR`), then:
```
npm install                                         # dev-only: pngjs, jpeg-js
node eval/precheck.mjs                              # counts, formats, dimension distribution (headers only)
node eval/run-images.mjs --split dev                # development run (may be repeated; every run is a new record)
node eval/run-parse.mjs --split dev                 # Lite rule phrase box on the 30 dev requests
node eval/run-images.mjs --split heldout --decision HO-1   # ONE run per decision; refused if a record exists
node eval/make-report.mjs --readme                  # docs/EVAL-REPORT.md, eval/published/summary.json, the section below
node scripts/verify-records.mjs                     # re-checks the hash chain of eval/records/
```
Data sources, licence terms, archive hashes and the metric papers: `eval/DATA-SOURCES.md`. Tuning procedure: `eval/TUNING-PROTOCOL.md`.## Privacy and network

The page CSP allows only same-origin loads (`connect-src 'self'`). Because a meta CSP does not cover workers, a service worker answers any request outside the app's own origin and path with a network error, and the worker lockdown refuses foreign `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `importScripts` and `Cache.add` or `addAll` calls. Exports are re-encoded from a canvas, so EXIF and other metadata are removed.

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
## Licence

MIT, see `LICENSE`.

## Verification results

See docs/verification/batch1-smoke-edge.json and batch1-smoke-chrome.json (timings, checks) and docs/screenshots/.
