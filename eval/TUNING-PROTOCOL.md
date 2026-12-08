# Auto-correct tuning protocol (declared before the first dev run)

Owner decision for this batch: the Auto-correct constants and the dehaze gain may be re-tuned only on the **development split**, following the frozen-key ownership rules (eval-plan 3 and 7). The held-out split is never used for tuning, and HO-1 runs once. This file is committed before any dev run so that the procedure cannot be changed after seeing dev numbers.

## What may change
The eight constants of `AUTO` in `src/pipeline/analyse.mjs` (keys `core.auto.*` in `params-frozen.json`): `redGain`, `wbStrength`, `levelsStrength`, `clip`, `hazeGain`, `hazeCap`, `contrast`, `saturation`. `hazeCap` is not tuned (stays 0.7). Nothing else is tuned: the baselines A1 and A2, the metrics, the downscale function and the pipeline constants stay as they are. Tag thresholds are computed from the dev statistics (not tuned) and frozen in `eval/tags.json`.

## Objective
Median over the dev images of the per-image mean CIEDE2000 between the Auto-correct output (arm A3) and the reference. Lower is better. The objective does not mention arm A1, so the tuning does not aim at G1. For speed each image is reduced to at most 512 px (the same `downscale` function) before the A3 render; the final dev and held-out runs render at full size and then reduce, so tuned values are applied at slightly different scale than they were fitted at.

## Procedure
One pass of coordinate descent over the keys in this fixed order, starting from the committed values (the design's starting values after the M1 to M3 synthetic tuning, B1-07):

| Order | Key | Candidate values |
|---|---|---|
| 1 | `hazeGain` | 0, 0.1, 0.3, 0.6, 1.0 |
| 2 | `wbStrength` | 0.5, 0.75, 1.0 |
| 3 | `levelsStrength` | 0, 0.25, 0.5, 0.75, 1.0 |
| 4 | `clip` (both ends) | 0.002, 0.005, 0.01, 0.02 |
| 5 | `redGain` | 0.6, 1.2, 1.8 |
| 6 | `contrast` | 0, 0.15, 0.3 |
| 7 | `saturation` | 0, 0.1, 0.2, 0.3 |

For each key, every candidate is scored with all other keys at their current best. A candidate replaces the current value only if its objective is lower by more than 0.01 CIEDE2000 (so noise is not chased); among candidates that qualify the lowest objective wins and ties keep the earlier (lower index) value. The scores of every candidate are saved in `eval/results/tuning-dev.json` (numbers only).

## Guard
The repository tests must stay green with the tuned values. If a tuned key breaks a test (for example the synthetic AC-07 and AC-10 tests of M2), that key falls back to the candidate nearest to the winner that keeps them green, and the fall-back is written to `docs/DECISIONS.md` with the objective cost. No test is edited or skipped to make a tuned value pass.

## Amendment A1 (written after the tuning pass, before the final dev run, before any held-out access)
The tuning pass (`eval/results/tuning-dev.json`) moved `hazeGain` to 1.0 and `wbStrength` to 0.5, among others. With those values the M2 synthetic acceptance test AC-07 fails (grey patches mean dE 8.21 against the limit of 6), and reverting either key alone does not fix it; both interact. The guard rule above did not say what to do when more than one key is involved, so it is made precise here without looking at any held-out data: walk back toward the starting values, one key at a time in the tuning order above (only keys that differ from their start), one grid point at a time toward the start value, running `test/synthetic.test.mjs` after each step, and stop at the first configuration that passes. `eval/tune-guard.mjs` does this, writes `eval/results/tuning-guard.json` with the dev objective of every step, and leaves the final constants in `src/pipeline/analyse.mjs`. The cost in dev objective is reported in `docs/EVAL-REPORT.md`. The synthetic tests are not edited. The consequence is stated plainly: the shipped Auto-correct is constrained by synthetic charts that have no open-water background (B1-07), and the real-photo optimum on dev was further away than the shipped values.

## After tuning
1. `eval/lib/frozen-sources.mjs` regenerates `params-frozen.json` with the tuned values; `src/pipeline/analyse.mjs` `AUTO` carries the same numbers (a test compares them).
2. `eval/tags.json` is computed from the dev statistics of the final dev run.
3. A full dev run with the final frozen parameters is made and its results table shown. It also satisfies the guard rule "a completed dev record exists for the current frozen parameters".
4. Commit, then HO-1 once.

## What this does not protect against
The dev split has about 248 images and seven tuned constants; a small amount of fitting to dev is expected, and the held-out result (HO-1) is the honest test. The references are "best existing output" of other methods, so tuning toward them is tuning toward the look of those methods.

## Amendment A2 (M8; dev split only; written before any matcher measurement, and after two dev-only depth checks: the browser-versus-Node depth parity on 10 dev images and a diagnostic of the depth guard on the first 30 dev images, which rejected the depth map on 29 of them)
Matcher thresholds (owner `request`; arms A7 and the Standard level of HO-3b and HO-3c in M9). The grid is the pre-declared one of eval-plan 5.1, 3 values each: `tau_hi` in {0.50, 0.55, 0.60}, `tau_lo` in {0.30, 0.35, 0.40}, `delta` in {0.04, 0.08, 0.12} (27 combinations, provisional values 0.55, 0.35, 0.08 in the middle). Each combination runs the 30 DEV requests through `src/lang/matcher.mjs` with MiniLM embeddings from onnxruntime-node (`eval/tune-matcher.mjs`). Choice rule as pre-declared: fewest wrong actions on dev, ties broken by fewest clarifications that were not needed. Made precise here: a wrong action is an edit executed that is not the expected plan (an actionable request whose executed plan is not exact, or any executed edit on a D or E request); a clarification not needed is a clarification on an actionable (A, B or C) request. Remaining ties: most exact parses, then the combination closest to the provisional values (sum of grid-step distances), then grid order. The result goes to `eval/results/matcher-tuning-dev.json` and the chosen values into `src/lang/matcher.mjs` and `params-frozen.json`. The weakness stated in eval-plan 5.1 applies: only 9 dev requests are non-actionable, so the thresholds are weakly identified.
Depth transform (owner `A4`; HO-2). The A4 keys keep the values of design 7.2 and are not tuned. Reason, stated before the dev run: arm A4 is arm A3 with the depth-aided transmission, blended by A3's frozen dehaze strength (`core.auto.hazeGain` 0.1, so dehaze is at most 0.07 on most images); the depth path can therefore move colours only a little whatever the A4 constants are, and tuning them on dev would mostly fit noise. The dev run reports the share of images where the guard of design 7.2 step 5 rejects the depth map (eval-plan 8, depth sanity).
