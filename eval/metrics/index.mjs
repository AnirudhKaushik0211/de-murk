// All per-image measurements for one arm output against its reference (eval-plan 6). Both images are reduced by the same function first.
import { toMetricSize, sameSize, checkInput } from './common.mjs';
import { labOfImage, meanDeltaE00Lab } from './ciede.mjs';
import { psnr } from './psnr.mjs';
import { ssim } from './ssim.mjs';
import { uciqe } from './uciqe.mjs';
import { uiqm } from './uiqm.mjs';
export function clippedFraction(img) {
  const n = img.width * img.height;
  let k = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) for (let c = 0; c < 3; c++) { const v = img.data[p + c]; if (v === 0 || v === 255) k++; }
  return k / (3 * n);
}
// Prepared reference: reduced once, Lab cached. Use the same prepared reference for every arm of one image.
export function prepareReference(refFull) {
  checkInput(refFull, 'reference');
  const ref = toMetricSize(refFull);
  return { img: ref, lab: labOfImage(ref) };
}
export function measure(outFull, prepared, { noReference = true } = {}) {
  checkInput(outFull, 'output');
  const out = toMetricSize(outFull);
  if (!sameSize(out, prepared.img)) throw new Error(`size mismatch after reduction: ${out.width}x${out.height} vs ${prepared.img.width}x${prepared.img.height}`);
  const p = psnr(out, prepared.img);
  const row = {
    de00: meanDeltaE00Lab(labOfImage(out), prepared.lab),
    psnr: p.value,
    psnr_identical: p.identical ? 1 : 0,
    ssim: ssim(out, prepared.img),
    clip: clippedFraction(out),
  };
  if (noReference) { row.uciqe = uciqe(out).value; row.uiqm = uiqm(out).value; }
  return row;
}
// No-reference metrics only (challenging set, or an arm without a reference).
export function measureNoReference(imgFull) {
  const img = toMetricSize(imgFull);
  return { uciqe: uciqe(img).value, uiqm: uiqm(img).value, clip: clippedFraction(img) };
}
