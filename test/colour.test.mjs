import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ciede2000, linearToLab, labToLinear, srgb8ToLab, SRGB_TO_LINEAR, encodeLinear, hueDegrees, hueDifference } from '../src/core/colour.mjs';
import { percentile, median, mad, histogram8 } from '../src/core/stats.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

test('CIEDE2000 matches all 34 published Sharma, Wu and Dalal test pairs (to 4 decimals)', () => {
  const rows = fs.readFileSync(path.join(here, 'data', 'sharma-ciede2000.txt'), 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => l.split(/\s+/).map(Number));
  assert.equal(rows.length, 34);
  for (const [L1, a1, b1, L2, a2, b2, expected] of rows) {
    assert.ok(Math.abs(ciede2000(L1, a1, b1, L2, a2, b2) - expected) < 5e-5, `${[L1, a1, b1, L2, a2, b2]} expected ${expected} got ${ciede2000(L1, a1, b1, L2, a2, b2)}`);
    assert.ok(Math.abs(ciede2000(L2, a2, b2, L1, a1, b1) - expected) < 5e-5, 'symmetric');
  }
});

test('sRGB 8-bit -> linear -> 8-bit returns every code unchanged', () => {
  for (let i = 0; i < 256; i++) assert.equal(encodeLinear(SRGB_TO_LINEAR[i]), i);
});

test('known Lab values: white, black, mid grey', () => {
  const o = [0, 0, 0];
  srgb8ToLab(255, 255, 255, o);
  assert.ok(Math.abs(o[0] - 100) < 0.01 && Math.abs(o[1]) < 0.01 && Math.abs(o[2]) < 0.01, String(o));
  srgb8ToLab(0, 0, 0, o);
  assert.ok(Math.abs(o[0]) < 1e-9);
  srgb8ToLab(119, 119, 119, o); // L* 50 grey
  assert.ok(Math.abs(o[0] - 50) < 0.2 && Math.abs(o[1]) < 0.01 && Math.abs(o[2]) < 0.01, String(o));
  srgb8ToLab(255, 0, 0, o); // sRGB red: L 53.24, a 80.09, b 67.20
  assert.ok(Math.abs(o[0] - 53.24) < 0.05 && Math.abs(o[1] - 80.09) < 0.1 && Math.abs(o[2] - 67.2) < 0.1, String(o));
});

test('Lab round trip: every 8-bit grey and 20000 random colours return within 0.5 of a code', () => {
  const lab = [0, 0, 0];
  const rgb = [0, 0, 0];
  let worst = 0;
  let s = 12345;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 20256; i++) {
    const c = i < 256 ? [i, i, i] : [Math.floor(rnd() * 256), Math.floor(rnd() * 256), Math.floor(rnd() * 256)];
    srgb8ToLab(c[0], c[1], c[2], lab);
    labToLinear(lab[0], lab[1], lab[2], rgb);
    for (let k = 0; k < 3; k++) {
      const back = (rgb[k] <= 0.0031308 ? 12.92 * rgb[k] : 1.055 * Math.pow(rgb[k], 1 / 2.4) - 0.055) * 255;
      worst = Math.max(worst, Math.abs(back - c[k]));
    }
  }
  assert.ok(worst < 0.5, `worst round-trip error ${worst}`);
});

test('hue helpers', () => {
  assert.equal(hueDegrees(1, 0), 0);
  assert.equal(hueDegrees(0, 1), 90);
  assert.equal(hueDegrees(-1, -1), 225);
  assert.equal(hueDifference(350, 10), 20);
  assert.equal(hueDifference(10, 350), 20);
});

test('stats helpers', () => {
  assert.equal(percentile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(percentile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(percentile([5], 0.9), 5);
  assert.equal(median([9, 1, 5]), 5);
  assert.ok(Math.abs(mad([1, 2, 3, 4, 100]) - 1.4826) < 1e-9);
  const rgba = new Uint8Array([0, 10, 255, 255, 0, 20, 255, 255, 128, 30, 0, 255]);
  const h = histogram8(rgba, 0, 64);
  assert.equal(h.reduce((a, b) => a + b, 0), 3);
  assert.equal(h[0], 2);
  assert.equal(h[32], 1);
});
