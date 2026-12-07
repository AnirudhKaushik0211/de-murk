// Synthetic underwater images with known truth (design 18.1). Used by the Node tests and by the browser smoke script.
// Scene: a 24-patch colour chart (18 colours and 6 greys, ColorChecker-like sRGB values) on a neutral, textured background chosen so that the
// scene mean is grey (the gray-world assumption holds exactly). A planar depth field z (metres) and the forward model
//   I_c = J_c * t_c + B_c * (1 - t_c),  t_c = exp(-beta_c * z)
// turn the scene J into an underwater image with known attenuation beta, background light B and depth z.
import { SRGB_TO_LINEAR, encodeLinear } from '../../src/core/colour.mjs';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CHART = [
  [115, 82, 68], [194, 150, 130], [98, 122, 157], [87, 108, 67], [133, 128, 177], [103, 189, 170],
  [214, 126, 44], [80, 91, 166], [193, 90, 99], [94, 60, 108], [157, 188, 64], [224, 163, 46],
  [56, 61, 150], [70, 148, 73], [175, 54, 60], [231, 199, 31], [187, 86, 149], [8, 133, 161],
  [243, 243, 242], [200, 200, 200], [160, 160, 160], [122, 122, 121], [85, 85, 85], [52, 52, 52],
];

export const GREY_PATCH_INDEXES = [18, 19, 20, 21, 22, 23];

// Returns {width, height, J (Float32Array, linear RGB x3), patches, truth ({width,height,data} RGBA 8-bit sRGB)}.
export function makeScene(width = 240, height = 160, meanLevel = 0.3) {
  const n = width * height;
  const J = new Float32Array(n * 3);
  const isChart = new Uint8Array(n);
  const patchSize = Math.round(height * 0.175);
  const gap = Math.round(patchSize * 0.21);
  const chartW = 6 * patchSize + 5 * gap;
  const chartH = 4 * patchSize + 3 * gap;
  const ox = Math.round((width - chartW) / 2);
  const oy = Math.round((height - chartH) / 2);
  const patches = [];
  for (let k = 0; k < 24; k++) {
    const col = k % 6;
    const row = Math.floor(k / 6);
    const x0 = ox + col * (patchSize + gap);
    const y0 = oy + row * (patchSize + gap);
    patches.push({ x0, y0, x1: x0 + patchSize, y1: y0 + patchSize, srgb: CHART[k], grey: GREY_PATCH_INDEXES.includes(k) });
    for (let y = y0; y < y0 + patchSize; y++) {
      for (let x = x0; x < x0 + patchSize; x++) {
        const i = y * width + x;
        isChart[i] = 1;
        for (let c = 0; c < 3; c++) J[3 * i + c] = SRGB_TO_LINEAR[CHART[k][c]];
      }
    }
  }
  // textured neutral background
  const tex = new Float32Array(n);
  let texSum = 0, bgCount = 0;
  const chartSum = [0, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (isChart[i]) { for (let c = 0; c < 3; c++) chartSum[c] += J[3 * i + c]; continue; }
      tex[i] = 1 + 0.35 * Math.sin((x / width) * 9.4) * Math.sin((y / height) * 7.1 + 0.6);
      texSum += tex[i]; bgCount++;
    }
  }
  for (let c = 0; c < 3; c++) {
    const base = (meanLevel * n - chartSum[c]) / texSum;
    for (let i = 0; i < n; i++) if (!isChart[i]) J[3 * i + c] = base * tex[i];
  }
  const truth = { width, height, data: new Uint8ClampedArray(n * 4) };
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) truth.data[4 * i + c] = encodeLinear(J[3 * i + c]);
    truth.data[4 * i + 3] = 255;
  }
  return { width, height, J, patches, truth, isChart };
}

export function randomCase(rng, { gz = [0, 1.5] } = {}) {
  const u = (a, b) => a + (b - a) * rng();
  return {
    beta: [u(0.25, 0.5), u(0.04, 0.1), u(0.02, 0.06)],
    B: [u(0.01, 0.05), u(0.15, 0.3), u(0.25, 0.45)],
    z0: u(1.5, 3.5), gz: u(gz[0], gz[1]), gx: u(0, 0.5),
  };
}

export function depthAt(c, x, y, w, h) { return c.z0 + c.gx * (x / w) + c.gz * (y / h); }

// Forward model. Returns {width,height,data} RGBA 8-bit sRGB and the per-pixel transmission for channel R and G (for truth ratios).
export function underwater(scene, c) {
  const { width: w, height: h, J } = scene;
  const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const z = depthAt(c, x, y, w, h);
      for (let k = 0; k < 3; k++) {
        const t = Math.exp(-c.beta[k] * z);
        out.data[4 * i + k] = encodeLinear(J[3 * i + k] * t + c.B[k] * (1 - t));
      }
      out.data[4 * i + 3] = 255;
    }
  }
  return out;
}

// What the same case would look like if the scene were a perfectly neutral grey (the truth for the cast hue).
export function neutralMeanLinear(scene, c, level = 0.3) {
  const { width: w, height: h } = scene;
  const m = [0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const z = depthAt(c, x, y, w, h);
    for (let k = 0; k < 3; k++) { const t = Math.exp(-c.beta[k] * z); m[k] += level * t + c.B[k] * (1 - t); }
  }
  return m.map((v) => v / (w * h));
}

// Mean direct transmission ratio t_R / t_G over the image (the truth for the red-to-green attenuation ratio).
export function trueAttenuationRatio(scene, c, k = 0, ref = 1) {
  const { width: w, height: h } = scene;
  let a = 0, b = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const z = depthAt(c, x, y, w, h);
    a += Math.exp(-c.beta[k] * z); b += Math.exp(-c.beta[ref] * z);
  }
  return a / b;
}

// Average sRGB colour inside a patch, shrunk by one quarter on each side to stay clear of edges.
export function patchMeanSrgb(img, p) {
  const m = Math.floor((p.x1 - p.x0) / 4);
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = p.y0 + m; y < p.y1 - m; y++) for (let x = p.x0 + m; x < p.x1 - m; x++) {
    const i = (y * img.width + x) * 4;
    r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; n++;
  }
  return [r / n, g / n, b / n];
}

// Large synthetic photo for timing: the scene is tiled and smoothly varied so the image is not trivially compressible. Returns RGBA.
export function makeLarge(width, height, c) {
  const scene = makeScene(240, 160);
  const base = underwater(scene, c);
  const out = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  for (let y = 0; y < height; y++) {
    const sy = Math.floor((y / height) * 160);
    for (let x = 0; x < width; x++) {
      const sx = Math.floor((x / width) * 240);
      const i = (sy * 240 + sx) * 4;
      const o = (y * width + x) * 4;
      const n = ((x * 7 + y * 13) & 7) - 3;
      out.data[o] = base.data[i] + n; out.data[o + 1] = base.data[i + 1] + n; out.data[o + 2] = base.data[i + 2] + n; out.data[o + 3] = 255;
    }
  }
  return out;
}
