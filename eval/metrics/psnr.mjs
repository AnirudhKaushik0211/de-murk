// PSNR (eval-plan 6): mean over R, G, B of 10 log10(255^2 / MSE_c). A channel with MSE 0 gets the cap of 100 dB before averaging.
// `identical` is true when all three channels have MSE 0 (the image equals the reference); the caller counts these images.
import { checkInput, sameSize } from './common.mjs';
export const PSNR_CAP = 100;
export function psnr(a, b) {
  checkInput(a); checkInput(b);
  if (!sameSize(a, b)) throw new Error('psnr: size mismatch');
  const n = a.width * a.height;
  const se = [0, 0, 0];
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    for (let c = 0; c < 3; c++) { const d = a.data[p + c] - b.data[p + c]; se[c] += d * d; }
  }
  let sum = 0;
  for (let c = 0; c < 3; c++) {
    const mse = se[c] / n;
    sum += mse === 0 ? PSNR_CAP : Math.min(PSNR_CAP, 10 * Math.log10((255 * 255) / mse));
  }
  return { value: sum / 3, identical: se[0] === 0 && se[1] === 0 && se[2] === 0 };
}
