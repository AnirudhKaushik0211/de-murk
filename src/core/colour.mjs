// Colour maths (design 6.4): sRGB <-> linear light, linear RGB <-> CIE Lab (D65), CIEDE2000 (Sharma, Wu, Dalal 2005).
// Pure functions over numbers and typed arrays; no browser APIs.

export const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function srgbToLinear(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
export function linearToSrgb(l) { return l <= 0.0031308 ? 12.92 * l : 1.055 * Math.pow(l, 1 / 2.4) - 0.055; }

// Linear light (0..1) to an 8-bit sRGB code through a 16384-step table. The table is the one encoder used by whole-image and tiled
// rendering, so both give identical bytes. sRGB -> linear -> sRGB returns every 8-bit code unchanged (tested).
export const ENCODE_STEPS = 16384;
const ENCODE_LUT = new Uint8Array(ENCODE_STEPS + 1);
for (let i = 0; i <= ENCODE_STEPS; i++) ENCODE_LUT[i] = Math.round(255 * linearToSrgb(i / ENCODE_STEPS));
export function encodeLinear(l) {
  if (!(l > 0)) return 0;
  if (l >= 1) return 255;
  return ENCODE_LUT[(l * ENCODE_STEPS + 0.5) | 0];
}

// D65 white, linear sRGB primaries.
const XN = 0.95047;
const YN = 1.0;
const ZN = 1.08883;
const EPS = 216 / 24389;
const KAPPA = 24389 / 27;

const f = (t) => (t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116);
const finv = (t) => { const t3 = t * t * t; return t3 > EPS ? t3 : (116 * t - 16) / KAPPA; };

// Table for the Lab companding function f(t) on [0, 1] (4096 steps, linear interpolation, max error about 5e-6 in f, 5e-4 in L*).
// The render loop uses it instead of Math.cbrt (design 6.3: the fused per-pixel pass has to stay inside the NFR-01 budget).
export const LAB_F_STEPS = 4096;
export const LAB_F_LUT = new Float64Array(LAB_F_STEPS + 2);
for (let i = 0; i <= LAB_F_STEPS + 1; i++) LAB_F_LUT[i] = f(Math.min(1, i / LAB_F_STEPS));
export const LAB_WHITE = [XN, YN, ZN];
// Writes L*, a*, b* to out[o], out[o+1], out[o+2]. Inputs are linear sRGB, clamped at zero.
export function linearToLab(r, g, b, out, o = 0) {
  if (r < 0) r = 0; if (g < 0) g = 0; if (b < 0) b = 0;
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / XN;
  const y = (0.2126729 * r + 0.7151522 * g + 0.072175 * b) / YN;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / ZN;
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  out[o] = 116 * fy - 16;
  out[o + 1] = 500 * (fx - fy);
  out[o + 2] = 200 * (fy - fz);
}

// Writes linear sRGB (unclamped) to out[o..o+2].
export function labToLinear(L, a, b, out, o = 0) {
  const fy = (L + 16) / 116;
  const x = XN * finv(fy + a / 500);
  const y = YN * (L > 8 ? fy * fy * fy : L / KAPPA);
  const z = ZN * finv(fy - b / 200);
  out[o] = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  out[o + 1] = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  out[o + 2] = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
}

export function srgb8ToLab(r8, g8, b8, out, o = 0) {
  linearToLab(SRGB_TO_LINEAR[r8], SRGB_TO_LINEAR[g8], SRGB_TO_LINEAR[b8], out, o);
}

export function hueDegrees(a, b) {
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return h;
}

// Smallest absolute difference between two angles in degrees (0..180).
export function hueDifference(h1, h2) {
  const d = Math.abs(h1 - h2) % 360;
  return d > 180 ? 360 - d : d;
}

const RAD = Math.PI / 180;
const POW25_7 = Math.pow(25, 7);

// CIEDE2000 colour difference, formulation of Sharma, Wu and Dalal (2005), with kL = kC = kH = 1.
export function ciede2000(L1, a1, b1, L2, a2, b2) {
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + POW25_7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const h1p = C1p === 0 ? 0 : hueDegrees(a1p, b1);
  const h2p = C2p === 0 ? 0 : hueDegrees(a2p, b2);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360; else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * RAD) / 2);
  const Lbarp = (L1 + L2) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let hbarp;
  if (C1p * C2p === 0) hbarp = h1p + h2p;
  else if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2;
  else if (h1p + h2p < 360) hbarp = (h1p + h2p + 360) / 2;
  else hbarp = (h1p + h2p - 360) / 2;
  const T = 1 - 0.17 * Math.cos((hbarp - 30) * RAD) + 0.24 * Math.cos(2 * hbarp * RAD) + 0.32 * Math.cos((3 * hbarp + 6) * RAD) - 0.2 * Math.cos((4 * hbarp - 63) * RAD);
  const dTheta = 30 * Math.exp(-(((hbarp - 275) / 25) ** 2));
  const Cbarp7 = Math.pow(Cbarp, 7);
  const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + POW25_7));
  const SL = 1 + (0.015 * (Lbarp - 50) ** 2) / Math.sqrt(20 + (Lbarp - 50) ** 2);
  const SC = 1 + 0.045 * Cbarp;
  const SH = 1 + 0.015 * Cbarp * T;
  const RT = -Math.sin(2 * dTheta * RAD) * RC;
  const l = dLp / SL;
  const c = dCp / SC;
  const h = dHp / SH;
  return Math.sqrt(l * l + c * c + h * h + RT * c * h);
}
