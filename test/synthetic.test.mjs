// Acceptance tests on synthetic underwater images with known truth (requirements AC-07 and AC-10; design 18.1).
// The thresholds below are the ones written in requirements.md and were fixed before any filter code existed. Algorithm constants were tuned on
// development seeds (1000 to 1999) only; these tests use different seeds (5000 and up).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeScene, randomCase, underwater, mulberry32, patchMeanSrgb, neutralMeanLinear, trueAttenuationRatio } from '../scripts/lib/synth.mjs';
import { analyse, autoCorrectState } from '../src/pipeline/analyse.mjs';
import { renderImage } from '../src/pipeline/render.mjs';
import { ciede2000, srgb8ToLab, linearToLab, hueDegrees, hueDifference, srgbToLinear } from '../src/core/colour.mjs';

const scene = makeScene();

function meanDeltaE(a, b) {
  const la = [0, 0, 0], lb = [0, 0, 0];
  let s = 0;
  const n = a.width * a.height;
  for (let i = 0; i < n; i++) {
    srgb8ToLab(a.data[4 * i], a.data[4 * i + 1], a.data[4 * i + 2], la);
    srgb8ToLab(b.data[4 * i], b.data[4 * i + 1], b.data[4 * i + 2], lb);
    s += ciede2000(la[0], la[1], la[2], lb[0], lb[1], lb[2]);
  }
  return s / n;
}

function greyDeltaE(img) {
  const out = [];
  const la = [0, 0, 0], lb = [0, 0, 0];
  for (const p of scene.patches) {
    if (!p.grey) continue;
    const m = patchMeanSrgb(img, p);
    linearToLab(srgbToLinear(m[0] / 255), srgbToLinear(m[1] / 255), srgbToLinear(m[2] / 255), la);
    srgb8ToLab(p.srgb[0], p.srgb[1], p.srgb[2], lb);
    out.push(ciede2000(la[0], la[1], la[2], lb[0], lb[1], lb[2]));
  }
  return out;
}

test('AC-07: Auto-correct cuts mean CIEDE2000 to the known truth by at least 40 percent and puts the grey patches within 6', () => {
  const N = 60;
  const rng = mulberry32(5000);
  let before = 0, after = 0, goodCases = 0, greyOk = 0, greyAll = 0, greyCount = 0;
  const failures = [];
  for (let c = 0; c < N; c++) {
    const p = randomCase(rng);
    const img = underwater(scene, p);
    const an = analyse(img);
    const fixed = renderImage(img, autoCorrectState(an), an);
    const b = meanDeltaE(img, scene.truth);
    const a = meanDeltaE(fixed, scene.truth);
    before += b; after += a;
    if (a <= 0.6 * b) goodCases++; else failures.push({ c, b: b.toFixed(1), a: a.toFixed(1) });
    const grey = greyDeltaE(fixed);
    const gm = grey.reduce((x, y) => x + y, 0) / grey.length;
    greyAll += gm; greyCount++;
    if (gm <= 6) greyOk++;
  }
  const pooled = after / before;
  console.log(`AC-07: pooled mean dE before ${(before / N).toFixed(2)}, after ${(after / N).toFixed(2)} (ratio ${pooled.toFixed(3)}); cases with >=40% cut ${goodCases}/${N}; grey patches mean dE ${(greyAll / greyCount).toFixed(2)}, cases within 6: ${greyOk}/${N}`);
  assert.ok(pooled <= 0.6, `pooled mean dE ratio ${pooled.toFixed(3)} must be at most 0.6`);
  assert.ok(goodCases >= 0.9 * N, `${goodCases}/${N} cases cut the error by 40 percent; failures ${JSON.stringify(failures.slice(0, 5))}`);
  assert.ok(greyAll / greyCount <= 6, `mean grey patch dE ${(greyAll / greyCount).toFixed(2)}`);
  assert.ok(greyOk >= 0.9 * N, `${greyOk}/${N} cases have grey patches within dE 6`);
});

test('AC-10: the water-colour estimate recovers the cast hue within 10 degrees and the red-to-green ratio within 15 percent on at least 90 percent of 200 cases', () => {
  const N = 200;
  const rng = mulberry32(7000);
  let ok = 0, hueOk = 0, ratioOk = 0;
  const worst = [];
  for (let c = 0; c < N; c++) {
    const p = randomCase(rng);
    const img = underwater(scene, p);
    const e = analyse(img).estimate;
    const m = neutralMeanLinear(scene, p);
    const lab = [0, 0, 0];
    linearToLab(m[0], m[1], m[2], lab);
    const trueHue = hueDegrees(lab[1], lab[2]);
    const trueRG = trueAttenuationRatio(scene, p, 0, 1);
    const dh = hueDifference(e.castHueDeg, trueHue);
    const dr = Math.abs(e.rg - trueRG) / trueRG;
    if (dh <= 10) hueOk++;
    if (dr <= 0.15) ratioOk++;
    if (dh <= 10 && dr <= 0.15) ok++; else worst.push({ c, dh: +dh.toFixed(1), dr: +dr.toFixed(3) });
  }
  console.log(`AC-10: both within tolerance ${ok}/${N}; hue within 10 deg ${hueOk}/${N}; ratio within 15% ${ratioOk}/${N}`);
  assert.ok(ok >= 0.9 * N, `${ok}/${N} cases pass; examples ${JSON.stringify(worst.slice(0, 5))}`);
});

test('analysis is deterministic and the estimate has sensible ranges', () => {
  const p = randomCase(mulberry32(1));
  const img = underwater(scene, p);
  const a1 = analyse(img);
  const a2 = analyse(img);
  assert.deepEqual(a1.estimate, a2.estimate);
  assert.ok(a1.estimate.haze >= 0 && a1.estimate.haze <= 1);
  assert.ok(a1.estimate.castHueDeg >= 0 && a1.estimate.castHueDeg < 360);
  assert.ok(a1.estimate.rg < 1, 'red is weaker than green underwater');
});
