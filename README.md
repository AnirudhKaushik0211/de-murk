# underwater-enhancer (working name: Resurface)

A static, client-only web page that corrects the colour cast of underwater photos. The LITE level is image processing with fixed filters. It is not an AI feature, needs no download and makes no network request beyond same-origin static files. Photos never leave the browser tab.

Status: batch 1 (milestones M1 to M3) of the approved design in `.agents/tasks/underwater-enhancer/`. Later levels (on-device models) are not built yet.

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

## Privacy and network

The page CSP allows only same-origin loads (`connect-src 'self'`). Because a meta CSP does not cover workers, a service worker answers any request outside the app's own origin and path with a network error, and the worker lockdown refuses foreign `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `importScripts` and `Cache.add` or `addAll` calls. Exports are re-encoded from a canvas, so EXIF and other metadata are removed.

## Licence

MIT, see `LICENSE`.

## Verification results

See docs/verification/batch1-smoke-edge.json and batch1-smoke-chrome.json (timings, checks) and docs/screenshots/.
