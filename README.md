# underwater-enhancer (working name: Resurface)

A static, client-only web page that corrects the colour cast of underwater photos. The LITE level is image processing with fixed filters. It is not an AI feature, needs no download and makes no network request beyond same-origin static files. Photos never leave the browser tab.

Status: milestones M1 to M7 of the approved design in `.agents/tasks/underwater-enhancer/` (Lite level and its evaluation harness). Later levels (on-device models) are not built yet.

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

## Licence

MIT, see `LICENSE`.

## Verification results

See docs/verification/batch1-smoke-edge.json and batch1-smoke-chrome.json (timings, checks) and docs/screenshots/.
