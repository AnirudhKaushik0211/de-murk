// Change report (design 19, FR-16, AC-11, M4).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeScene, randomCase, underwater, mulberry32 } from '../scripts/lib/synth.mjs';
import { analyse, autoCorrectState } from '../src/pipeline/analyse.mjs';
import { renderImage } from '../src/pipeline/render.mjs';
import { computeReport, reportToHtml, reportToJson, FAITHFUL_TEXT, parameterSentences, structureSsim } from '../src/pipeline/report.mjs';
import { identityState, setParam, PARAMS, getParam } from '../src/core/schema.mjs';
import { MaskStore, fillRect } from '../src/pipeline/masks.mjs';
import { histogram8 } from '../src/core/stats.mjs';
const scene = makeScene(240, 160);
const img = underwater(scene, randomCase(mulberry32(9400)));
const an = analyse(img);
const make = (state, masks = []) => { const out = renderImage(img, state, an); return computeReport({ p0: img, p1: out, provenance: out.provenance, state, estimate: an.estimate, masks, name: 'test.png', fullWidth: 240, fullHeight: 160 }); };
test('identity edit: no parameters listed, zero colour difference, structure fully preserved, faithful statement', () => {
  const r = make(identityState());
  assert.equal(r.parameters.length, 0);
  assert.equal(r.colourDifference.rows[0].dE00, 0);
  assert.ok(Math.abs(r.structure.ssim - 1) < 1e-9);
  assert.equal(r.provenance.generatedFraction, 0);
  assert.equal(r.provenance.statement, FAITHFUL_TEXT);
});
test('AC-11: random edits list every non-default parameter in words, histograms add up, generated pixels are 0 percent', () => {
  const rnd = mulberry32(9401);
  const u = (a, b) => a + (b - a) * rnd();
  for (let k = 0; k < 25; k++) {
    let s = identityState();
    for (const p of PARAMS) if (rnd() < 0.5) s = setParam(s, p.id, u(p.min, p.max));
    const r = make(s);
    const expected = PARAMS.filter((p) => getParam(s, p.id) !== p.def).map((p) => p.id).sort();
    assert.deepEqual(r.parameters.map((p) => p.id).sort(), expected);
    for (const p of r.parameters) assert.ok(typeof p.sentence === 'string' && p.sentence.length > 15, `sentence for ${p.id}`);
    const n = img.width * img.height;
    for (const side of ['before', 'after']) for (const ch of ['r', 'g', 'b', 'l']) assert.equal(r.histograms[side][ch].reduce((a, b) => a + b, 0), n, `${side} ${ch} counts every pixel`);
    assert.equal(r.provenance.generatedFraction, 0);
    const html = reportToHtml(r);
    assert.match(html, /Generated pixels: 0\.0 %/);
    assert.ok(html.includes(FAITHFUL_TEXT));
  }
});
test('histograms are the true 256-bin counts of the original and the edited picture', () => {
  const s = autoCorrectState(an);
  const out = renderImage(img, s, an);
  const r = computeReport({ p0: img, p1: out, state: s, estimate: an.estimate });
  assert.deepEqual(r.histograms.before.g, Array.from(histogram8(img.data, 1)));
  assert.deepEqual(r.histograms.after.r, Array.from(histogram8(out.data, 0)));
  assert.ok(r.clipping.after.low >= 0 && r.clipping.after.high <= 1);
});
test('colour difference: brighter edit gives a positive mean lightness change; masks give one row each plus everything else', () => {
  const st = new MaskStore(240, 160);
  const m = st.create({ label: 'box' });
  st.edit(m.id, (d) => fillRect(d, 240, 160, 0, 0, 120, 160));
  const s = identityState();
  s.regions.push({ mask: m.id, feather: 0, ops: { exposure: 1 } });
  const out = renderImage(img, s, an, null, st);
  const r = computeReport({ p0: img, p1: out, provenance: out.provenance, state: s, estimate: an.estimate, masks: [{ label: 'box', data: m.data, w: 240, h: 160 }] });
  const names = r.colourDifference.rows.map((x) => x.name);
  assert.deepEqual(names, ['Whole image', 'Mask: box', 'Everything else']);
  const [all, box, rest] = r.colourDifference.rows;
  assert.ok(box.dL > 5 && box.dE00 > 2, `masked area changed (dL ${box.dL.toFixed(1)})`);
  assert.equal(rest.dE00, 0);
  assert.ok(Math.abs(box.share + rest.share - 1) < 1e-9);
  assert.ok(all.dE00 > 0 && all.dE00 < box.dE00);
  assert.ok(r.parameters.some((p) => /Region 1/.test(p.sentence)));
  const grid = make(setParam(identityState(), 'exposure', 1)).colourDifference.rows;
  assert.equal(grid.length, 10, 'whole image plus a 3 by 3 grid when there are no masks');
});
test('a destructive edit lowers the structure indicator, a plain colour edit keeps it high', () => {
  const colour = make(autoCorrectState(an));
  assert.ok(colour.structure.ssim > 0.8, `colour edit ssim ${colour.structure.ssim}`);
  const scrambled = { width: img.width, height: img.height, data: Uint8ClampedArray.from(img.data) };
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const p = (y * img.width + x) * 4; const q = (((y * 7) % img.height) * img.width + ((x * 13) % img.width)) * 4; scrambled.data[p] = img.data[q]; scrambled.data[p + 1] = img.data[q + 1]; scrambled.data[p + 2] = img.data[q + 2]; }
  assert.ok(structureSsim(img, scrambled) < colour.structure.ssim);
});
test('the HTML report is self-contained: no script, no style, no external reference, escapes text', () => {
  const r = make(autoCorrectState(an));
  r.image.name = '<b>"x"</b>.png';
  const html = reportToHtml(r);
  assert.ok(!/<script|<style|\sstyle=|\son[a-z]+=|https?:|src=|href=/i.test(html), 'no active or external content');
  assert.ok(html.includes('&lt;b&gt;'), 'file name is escaped');
  assert.match(html, /default-src 'none'/);
  assert.equal((html.match(/<svg /g) || []).length, 4, 'four inline histograms');
  const j = JSON.parse(reportToJson(r));
  assert.equal(j.v, 1);
  assert.equal(j.provenance.generatedFraction, 0);
});
test('plain-language sentences name the reason for red recovery from the estimate', () => {
  const s = setParam(identityState(), 'red_recovery', 0.4);
  const t = parameterSentences(s, { rg: 0.62, haze: 0.2, castHueDeg: 180, castChroma: 20 }).find((x) => x.id === 'red_recovery').sentence;
  assert.match(t, /38 % weaker than green/);
});
