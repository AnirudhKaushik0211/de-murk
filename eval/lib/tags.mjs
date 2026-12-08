// Image tags (eval-plan 5.3): statistics of the RAW image on its 512 px reduction; thresholds are the 30 % extreme of each statistic on the dev
// distribution, computed once and frozen in eval/tags.json. A tag applies when the value is on the extreme side of its threshold.
import { SRGB_TO_LINEAR, linearToLab } from '../../src/core/colour.mjs';
import { percentileSorted } from '../../src/core/stats.mjs';
import { patchMin } from '../../src/pipeline/analyse.mjs';
import { downscale } from '../../src/pipeline/proxy.mjs';
export const TAGS = Object.freeze({
  green: { stat: 'a', side: 'low' },       // low mean a*
  blue: { stat: 'b', side: 'low' },        // low mean b*
  dark: { stat: 'L', side: 'low' },        // low mean L*
  flat: { stat: 'Lstd', side: 'low' },     // low L* standard deviation
  washed: { stat: 'chroma', side: 'low' }, // low mean chroma
  hazy: { stat: 'dark', side: 'high' },    // high mean dark-channel value
  redweak: { stat: 'rg', side: 'low' },    // low R/G ratio
});
export const TAG_QUANTILE = 0.3;
export function tagStats(raw) {
  const img = downscale(raw, 512);
  const { width: w, height: h, data } = img;
  const n = w * h;
  const lab = [0, 0, 0];
  let sL = 0, sL2 = 0, sa = 0, sb = 0, sc = 0, sR = 0, sG = 0;
  const dc = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    linearToLab(SRGB_TO_LINEAR[r], SRGB_TO_LINEAR[g], SRGB_TO_LINEAR[b], lab);
    sL += lab[0]; sL2 += lab[0] * lab[0]; sa += lab[1]; sb += lab[2]; sc += Math.hypot(lab[1], lab[2]);
    sR += r; sG += g;
    dc[i] = Math.min(r, g, b) / 255;
  }
  const dark = patchMin(dc, w, h, 7);
  let sd = 0;
  for (let i = 0; i < n; i++) sd += dark[i];
  const mL = sL / n;
  return { L: mL, Lstd: Math.sqrt(Math.max(0, sL2 / n - mL * mL)), a: sa / n, b: sb / n, chroma: sc / n, dark: sd / n, rg: sG > 0 ? sR / sG : 0 };
}
export function tagThresholds(devStats) {
  const out = {};
  for (const [tag, def] of Object.entries(TAGS)) {
    const v = Float64Array.from(devStats.map((s) => s[def.stat])).sort();
    out[tag] = { stat: def.stat, side: def.side, quantile: def.side === 'low' ? TAG_QUANTILE : 1 - TAG_QUANTILE, threshold: percentileSorted(v, def.side === 'low' ? TAG_QUANTILE : 1 - TAG_QUANTILE) };
  }
  return out;
}
export function tagsOf(stats, thresholds) {
  return Object.entries(thresholds).filter(([, t]) => (t.side === 'low' ? stats[t.stat] <= t.threshold : stats[t.stat] >= t.threshold)).map(([k]) => k);
}
