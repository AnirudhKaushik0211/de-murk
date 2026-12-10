# Publish checklist (draft for the owner)

Status: draft written by the build agent at the end of M10. Nothing was pushed, no remote exists, and no repository was created. You create the two GitHub repositories and push yourself, from your personal account.

The result is a **public static site**. There is no login, no server and no secret. That is deliberate: the page must be fetchable by anyone. The security rule that applies is "public content stays public, and nothing private rides along": no credentials, no unreleased data, no internal references, and the local server never listens beyond this machine.

## 1. Blocking items (do not publish until each is done)

- [x] **BLOCKING: read and decide on the Places2 / LaMa weight licence terms.** The object-removal weights (`Carve/LaMa-ONNX`, `lama_fp32.onnx`, 208.0 MB) are the LaMa model trained on the Places2 dataset. LaMa's code and weights are released under Apache-2.0, but the training data's terms of use say the data may be used only for non-commercial research and educational purposes and must not be distributed. Whether publishing the trained weights on a public site is compatible with that is **your decision, and this repository does not record that you accepted anything.** Sources to read:
  - Places2 terms of use: http://places2.csail.mit.edu/download.html (archived copy: https://web.archive.org/web/2019/http://places2.csail.mit.edu/download.html; the quoted terms are in `docs/SPIKE-REPORT.md` section 8)
  - LaMa code and licence: https://github.com/advimman/lama (file `LICENSE`)
  - The ONNX conversion that the site would host: https://huggingface.co/Carve/LaMa-ONNX
  - The original weights: https://huggingface.co/smartywu/big-lama
  - If you decide not to host them: remove the `lama` entry from `MODELS` in `scripts/make-manifest.mjs`, run it, and rebuild. The page then shows no object-removal download and the generative panel never appears. Nothing else changes. (Also remove "object removal" sentences from the README and `docs/CLAIMS-LEDGER.md` row 10.)
  - Record your decision here: `Decision: host the LaMa weights (owner; non-commercial portfolio)  Date: 2026-12-08`
- [x] **BLOCKING: review the Regions (CLIPSeg) redistribution terms.** The base model card says Apache-2.0 and the code is MIT, but the training data (PhraseCut, built on Visual Genome) states no licence of its own and its terms were not read. Sources: https://huggingface.co/CIDAS/clipseg-rd64-refined, https://github.com/timojl/clipseg, https://github.com/ChenyunWu/PhraseCutDataset, https://homes.cs.washington.edu/~ranjay/visualgenome/. Same choice as above: host it or drop the `regions` entry. `Decision: host Regions (CLIPSeg) (owner)  Date: 2026-12-08`
- [x] Matcher (`Xenova/all-MiniLM-L6-v2`): Apache-2.0 on the card (https://huggingface.co/Xenova/all-MiniLM-L6-v2). Keep the licence notice that `scripts/split-models.mjs --out` writes into the models site README. `Confirmed: owner, 2026-12-08`
- [x] UIEB: confirm that a public README with aggregate numbers only meets the "academic purposes" wording of the dataset terms (https://li-chongyi.github.io/proj_benchmark.html). No UIEB image is in the repository (`scripts/precommit-scan.mjs`, `scripts/publish-scan.mjs`). This was open decision OD-05. `Decision: publish aggregate numbers only (owner, 2026-12-08)`

Weights hosted by the owner: **matcher, Regions (CLIPSeg) and object removal (LaMa) only.** The depth model and the language model are not hosted (owner decisions, `docs/DECISIONS.md` M10-01 and M10-02).

## 2. Names

The product name is **De-murk** (decided; `PRODUCT_NAME` in `src/ui/strings.mjs` and the README title). Suggested repositories: `de-murk` (the app) and `de-murk-models` (the model files), both public, both on GitHub Pages of the same account, so that the site is `https://<user>.github.io/de-murk/` and the model files are at `https://<user>.github.io/de-murk-models/`. Same origin, so the page policy `connect-src 'self'` holds and no CORS setting is needed.

## 3. Verify before you push (each command from the repository root)

| Check | Command | Expected |
|---|---|---|
| Unit tests | `node --test test/*.test.mjs` | all pass (the M10 final run is in the commit message) |
| Lite and Standard browser checks | `node scripts/smoke.mjs`, `node scripts/smoke-m8.mjs`, `node scripts/smoke-m9.mjs`, `node scripts/smoke-m10.mjs` | no FAIL line |
| Import graph | `node scripts/check-imports.mjs` | `import graph ok` |
| Vendored files | `node scripts/verify-assets.mjs` | ok |
| Held-out records | `node scripts/verify-records.mjs` | 16 records, chain ok |
| Image guard | `node scripts/precommit-scan.mjs --all` | ok (no image under `eval/`) |
| Publish scan | `node scripts/publish-scan.mjs` | `publish scan ok` (no secret, weights, stray image, workspace path or internal reference in any tracked file) |
| Local server binds loopback | `node scripts/serve.mjs` prints `serving on 127.0.0.1:8080 (loopback only)`; `test/m10.test.mjs` scans every script for wildcard binds | yes |
| CSP | `smoke-m10.mjs` and `test/m10.test.mjs`: `script-src 'self' 'wasm-unsafe-eval'`, no inline script, no third-party request | pass |
| Offline | `smoke-m10.mjs`: server stopped, page, Auto-correct, export and results page still work | pass |

## 4. Build the two sites

1. App: `node scripts/build.mjs --models-base ../de-murk-models/`. This writes `dist/` with the models folder pointing at the sibling site and the offline file list (`build-manifest.json`, every file with its SHA-256). Push the source tree to the `main` branch of `de-murk`, and publish the contents of `dist/` as the Pages source, for example on a `gh-pages` branch (Pages source: `gh-pages`, root folder). Do not use the source tree itself as the Pages source: it has no `build-manifest.json` (no offline shell) and points the models at `models/`.
2. Models: `node scripts/split-models.mjs --out models-publish`. It cuts the two files above 100 MB into parts of at most 64 MB (GitHub rejects larger files), verifies every part against `src/models/manifest.json`, and writes `.nojekyll` and a README with the licences. Commit the contents of `models-publish/` to the `main` branch of `de-murk-models`. Expected size: about 372 MB (matcher 23.7, Regions 141.8, object removal 208.0 MB), below the 1 GB soft limit of a Pages site.
3. Turn on GitHub Pages: `de-murk` from `gh-pages` (root), `de-murk-models` from `main` (root).

## 5. After deploying: anonymous fetch (required)

The site is public, so it must work for a visitor with no account and no cookie. Run from any machine, signed out:

```
node scripts/check-deployed.mjs https://<user>.github.io/de-murk/ https://<user>.github.io/de-murk-models/
```

Required: every line `PASS` and the last line `anonymous fetch ok`. The script sends plain GET requests with no credentials, requires HTTP 200 for the page files, compares all files of `build-manifest.json` by size and SHA-256, and checks that every model file or part of the manifest is served with the right size. A failing line means: do not announce the site. Then open the site in a private window, open the Models panel, and try one download (matcher, 46.2 MB) from the deployed site.

## 6. Content review

- [ ] README: read the lead and the results section. It must say what the benchmark found (four nulls), with no accuracy or AI-superiority claim. `docs/CLAIMS-LEDGER.md` lists every public claim with its evidence.
- [ ] Screenshots in `docs/screenshots/` are made from the samples only (`data/samples/ATTRIBUTION.md`: the synthetic chart, and since M11 the public-domain NOAA photograph `data/samples/diver-on-reef.jpg`, licence checked on its Commons file page). `docs/m0-montage.png` and `docs/m0-lama.png` use one NOAA public-domain photograph (Wikimedia Commons); delete them if you want only synthetic images.
- [ ] The planning documents (`requirements.md`, `design.md`, `eval-plan.md` in the `.agents` folder) are not in the repository, and the README says so. Copy `eval-plan.md` into `docs/` if you want the pre-registration public; check it first for anything you do not want public.
- [x] `LICENSE` names "Anirudh Kaushik" as the copyright holder, and commits carry the AnirudhKaushik0211 noreply identity. Confirm both are what you want public.
- [ ] Personal accounts only for both repositories and for GitHub Pages.

## 7. Known limits you should be aware of (not blockers)

- One browser engine and one machine were tested (headless Edge 158 on a Core Ultra 5 235U). Chrome was tested for the Lite flows in M1 to M3. Firefox and Safari were not tested.
- A manual keyboard-only walkthrough was not done. axe-core found no serious or critical violation on the loaded page, the open change report, the Models panel and the results page (`docs/verification/m10-smoke-edge.json`).
- Masks are rough and have no accuracy number; the 24-image annotation was skipped by decision.
- CLIPSeg browser-versus-Node mask parity and the full pipeline parity test AC-30 were not done.
- Memory use of the optional models is high: Regions about 1.2 to 1.4 GB, object removal about 1.1 GB while they run (`docs/DATA-USAGE.md`, `docs/DECISIONS.md` M8-12).
- `requirements.md` NFR-02 does not yet carry the M9-01 sentence (agents cannot edit that file). The language-model ceiling is moot now that the model is removed.

## 8. Rollback

Pages serves what is on the main branch. To take the site down, make the repository private or delete the Pages source branch; a visitor's browser keeps its own copy of the app shell and any downloaded models until it clears site data (the Models panel has "Remove downloaded models").
