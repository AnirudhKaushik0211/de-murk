'use strict';
// Builds docs/m0-montage.png for one public-domain test image: input | depth (Node uint8) | depth (browser WebGPU q4f16) | CLIPSeg "water" and "a fish" masks (browser uint8 WASM) | LaMa fill (WebGPU, else WASM).
// Source image: NOAA Photo Library / Wikimedia Commons, public domain (see logs/images-manifest.json). Pure Node, zlib PNG writer.
const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const TMP = path.join(__dirname, 'tmp');
const IMG = process.argv[2] || 'ext06.jpg';
const f32 = (f) => { const b = fs.readFileSync(f); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
function png(w, h, rgb) { const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); } const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); }
const H = 256;
function panelFromRGBA(rgba, w, h) { const W = Math.round(w * H / h); const out = Buffer.alloc(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const sx = Math.min(w - 1, Math.floor(x * w / W)), sy = Math.min(h - 1, Math.floor(y * h / H)); const i = (sy * w + sx) * 4; const o = (y * W + x) * 3; out[o] = rgba[i]; out[o + 1] = rgba[i + 1]; out[o + 2] = rgba[i + 2]; } return { W, buf: out }; }
function panelFromScalar(a, aw, ah, W, mode, base) { const out = Buffer.alloc(W * H * 3); let mn = Infinity, mx = -Infinity; if (mode === 'norm') { for (const v of a) { if (v < mn) mn = v; if (v > mx) mx = v; } } for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const sx = Math.min(aw - 1, Math.floor(x * aw / W)), sy = Math.min(ah - 1, Math.floor(y * ah / H)); const v = a[sy * aw + sx]; const o = (y * W + x) * 3;
  if (mode === 'norm') { const g = Math.round(255 * (v - mn) / (mx - mn || 1)); out[o] = g; out[o + 1] = g; out[o + 2] = g; } else { const m = v > 0; const bi = base ? (y * W + x) * 3 : 0; out[o] = base ? (m ? Math.min(255, base[bi] * 0.4 + 150) : base[bi] * 0.5) : (m ? 255 : 0); out[o + 1] = base ? (m ? base[bi + 1] * 0.4 : base[bi + 1] * 0.5) : (m ? 255 : 0); out[o + 2] = base ? (m ? base[bi + 2] * 0.4 : base[bi + 2] * 0.5) : (m ? 255 : 0); } } return out; }
(async () => {
  const p = JSON.parse(fs.readFileSync(path.join(TMP, 'pix', IMG + '.json'), 'utf8')); const rgba = Buffer.from(p.rgba, 'base64');
  const base = panelFromRGBA(rgba, p.w, p.h); const W = base.W; const panels = [base.buf];
  const dn = path.join(TMP, 'out', 'node-depth-uint8', IMG + '.f32'), dg = path.join(TMP, 'out', 'depth-q4f16-webgpu', IMG + '.f32');
  const dims = (d) => { const n = d.length; const aspect = p.w / p.h; let bh = Math.round(Math.sqrt(n / aspect) / 14) * 14; let bw = n / bh; if (!Number.isInteger(bw)) { bh = 518; bw = n / bh; } return [bw, bh]; };
  for (const f of [dn, dg]) if (fs.existsSync(f)) { const d = f32(f); const [bw, bh] = dims(d); panels.push(panelFromScalar(d, bw, bh, W, 'norm')); }
  const cs = path.join(TMP, 'out', 'clipseg-uint8-wasm', IMG + '.f32');
  if (fs.existsSync(cs)) { const L = f32(cs); const n = 352 * 352; for (const k of [0, 1]) panels.push(panelFromScalar(L.subarray(k * n, (k + 1) * n), 352, 352, W, 'mask', base.buf)); }
  const out = Buffer.alloc(W * panels.length * H * 3); panels.forEach((pb, i) => { for (let y = 0; y < H; y++) pb.copy(out, (y * W * panels.length + i * W) * 3, y * W * 3, (y + 1) * W * 3); });
  fs.mkdirSync(path.join(__dirname, '..', 'docs'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, '..', 'docs', 'm0-montage.png'), png(W * panels.length, H, out));
  // LaMa strip: input | mask | output (WebGPU)
  const li = path.join(TMP, 'out', 'lama-input.rgba'), lo = path.join(TMP, 'out', fs.existsSync(path.join(TMP, 'out', 'lama-webgpu', 'out.f32')) ? 'lama-webgpu' : 'lama-wasm', 'out.f32'), lm = path.join(TMP, 'out', 'lama-mask.f32');
  if (fs.existsSync(li) && fs.existsSync(lo) && fs.existsSync(lm)) {
    const inp = fs.readFileSync(li), o = f32(lo), m = f32(lm), n = 512 * 512; const S = 512; const buf = Buffer.alloc(S * 3 * S * 3);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = y * S + x; const put = (px, r, g, b) => { const q = (y * S * 3 + px * S + x) * 3; buf[q] = r; buf[q + 1] = g; buf[q + 2] = b; };
      put(0, inp[i * 4], inp[i * 4 + 1], inp[i * 4 + 2]); put(1, m[i] > 0 ? 255 : 0, m[i] > 0 ? 255 : 0, m[i] > 0 ? 255 : 0);
      const cl = (v) => Math.max(0, Math.min(255, Math.round(v))); put(2, cl(o[i]), cl(o[n + i]), cl(o[2 * n + i])); }
    fs.writeFileSync(path.join(__dirname, '..', 'docs', 'm0-lama.png'), png(S * 3, S, buf));
  }
  console.log('wrote docs/m0-montage.png panels', panels.length);
})();

