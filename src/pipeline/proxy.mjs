// Proxy images (design 6.1 and 6.5). An image is {width, height, data} with data an RGBA Uint8 array (alpha already flattened to 255).

// Box-average downscale by the smallest integer factor that brings the longest side to at most maxSide.
// Averages are taken on the 8-bit sRGB codes. Returns the input itself (not a copy) when no reduction is needed.
export function downscale(img, maxSide) {
  const { width: w, height: h, data } = img;
  const f = Math.max(1, Math.ceil(Math.max(w, h) / maxSide));
  if (f === 1) return img;
  const ow = Math.max(1, Math.floor(w / f));
  const oh = Math.max(1, Math.floor(h / f));
  const out = new Uint8ClampedArray(ow * oh * 4);
  const area = f * f;
  for (let oy = 0; oy < oh; oy++) {
    for (let ox = 0; ox < ow; ox++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < f; dy++) {
        let i = ((oy * f + dy) * w + ox * f) * 4;
        for (let dx = 0; dx < f; dx++, i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; }
      }
      const o = (oy * ow + ox) * 4;
      out[o] = (r + (area >> 1)) / area;
      out[o + 1] = (g + (area >> 1)) / area;
      out[o + 2] = (b + (area >> 1)) / area;
      out[o + 3] = 255;
    }
  }
  return { width: ow, height: oh, data: out };
}

// Flatten straight (non-premultiplied) RGBA onto white in place. Returns true when any pixel was not fully opaque.
export function flattenAlphaOnWhite(data) {
  let any = false;
  for (let i = 3; i < data.length; i += 4) {
    const a = data[i];
    if (a === 255) continue;
    any = true;
    const k = a / 255;
    data[i - 3] = data[i - 3] * k + 255 * (1 - k);
    data[i - 2] = data[i - 2] * k + 255 * (1 - k);
    data[i - 1] = data[i - 1] * k + 255 * (1 - k);
    data[i] = 255;
  }
  return any;
}
