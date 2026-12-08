// Image decoding for the evaluation (design 18.2): pngjs and jpeg-js (dev-only dependencies). The decoder is chosen by magic bytes, not by extension,
// because some UIEB files named .png contain JPEG data (eval/DATA-SOURCES.md). Alpha is flattened onto white as the product does.
import fs from 'node:fs';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { flattenAlphaOnWhite } from '../../src/pipeline/proxy.mjs';
import { sniffFormat } from '../precheck.mjs';
export function decodeBuffer(buf, name = 'image') {
  const format = sniffFormat(buf);
  let width, height, data;
  if (format === 'png') {
    const p = PNG.sync.read(buf);
    ({ width, height } = p);
    data = new Uint8ClampedArray(p.data.buffer, p.data.byteOffset, p.data.length).slice();
  } else if (format === 'jpeg') {
    const j = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
    ({ width, height } = j);
    data = new Uint8ClampedArray(j.data.buffer, j.data.byteOffset, j.data.length).slice();
  } else throw new Error(`${name}: unknown image format`);
  if (data.length !== width * height * 4) throw new Error(`${name}: decoded size mismatch`);
  flattenAlphaOnWhite(data);
  return { width, height, data, format };
}
export function decodeFile(file) { return decodeBuffer(fs.readFileSync(file), file); }
