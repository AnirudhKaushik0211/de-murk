// Depth parity check (eval-plan 9.4): the browser product path (headless Edge, the shipped worker src/ai/worker-vision.mjs, ONNX Runtime Web WASM) against
// the Node evaluation path (onnxruntime-node CPU) on the first 10 DEV images of eval/split.json. Both get identical decoded RGBA (decoded in Node) and build
// the input tensor with the same code (src/ai/preprocess.mjs). Pre-registered pass mark: Spearman at least 0.99 on every image.
// The images are sent to a local browser over the DevTools socket on 127.0.0.1 only; nothing is written to disk except the numbers.
//   node eval/depth-parity.mjs            (writes eval/results/depth-parity-dev.json; refuses to overwrite)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from '../scripts/serve.mjs';
import { decodeFile } from './lib/decode.mjs';
import { uiebDir, SETS } from './precheck.mjs';
import { depthFromImage, spearman, versions, depthFileSha256 } from './lib/depth-node.mjs';
import { depthEstimate } from '../src/pipeline/depth.mjs';
import { analyse } from '../src/pipeline/analyse.mjs';
import { downscale } from '../src/pipeline/proxy.mjs';
import { REPO_ROOT } from './lib/frozen-sources.mjs';
const require = createRequire(import.meta.url);
const { openEdge } = require('../scripts/lib/browser.cjs');
export const PARITY_MIN_SPEARMAN = 0.99;
const pearson = (a, b) => { let ma = 0, mb = 0; const n = a.length; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n; let s = 0, sa = 0, sb = 0; for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; s += x * y; sa += x * x; sb += y * y; } return s / Math.sqrt(sa * sb); };
// The depth entry was removed from the product manifest in M10; the evaluation reads it from eval/evaluated-models.json.
const EVALUATED_JSON = fs.readFileSync(path.join(REPO_ROOT, 'eval', 'evaluated-models.json'), 'utf8');
export async function openModelPage({ install = ['depth'] } = {}) {
  const srv = await createServer({ root: REPO_ROOT });
  const d = await openEdge({});
  await d.goto(srv.origin + '/');
  const res = await d.evaluate(`(async () => {
    const { createManager } = await import('/src/models/manager.mjs');
    const manifest = await JSON.parse(${JSON.stringify(EVALUATED_JSON)});
    const m = createManager({ manifest, modelsUrl: location.origin + '/models/' });
    const t0 = performance.now();
    await m.install(${JSON.stringify(install)}, { consent: true });
    const w = new Worker('/src/ai/worker-vision.mjs', { type: 'module' });
    const pending = new Map(); let next = 1;
    await new Promise((r) => { w.onmessage = (e) => { if (e.data && e.data.id === 0) r(); }; });
    w.onmessage = (e) => { const p = pending.get(e.data.id); if (p) { pending.delete(e.data.id); e.data.ok ? p.resolve(e.data.result) : p.reject(new Error(e.data.error.code + ' ' + e.data.error.message)); } };
    window.__vis = (task, args, transfer) => new Promise((resolve, reject) => { const id = next++; pending.set(id, { resolve, reject }); w.postMessage({ id, task, args }, transfer || []); });
    const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const toB64 = (f) => { const u = new Uint8Array(f.buffer, f.byteOffset, f.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
    window.__depth = async (rgbaB64, width, height) => { const rgba = new Uint8ClampedArray(b64(rgbaB64).buffer); const r = await window.__vis('depth', { rgba, width, height }, [rgba.buffer]); return { width: r.width, height: r.height, ms: r.ms, loadMs: r.loadMs, data: toB64(r.data) }; };
    return { installMs: performance.now() - t0 };
  })()`);
  return { srv, d, installMs: res.installMs, close: async () => { await d.close(); await srv.close(); } };
}
export async function browserDepth(page, img) {
  const r = await page.d.evaluate(`window.__depth(${JSON.stringify(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length).toString('base64'))}, ${img.width}, ${img.height})`);
  const b = Buffer.from(r.data, 'base64');
  return { width: r.width, height: r.height, ms: r.ms, data: new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice() };
}
async function main() {
  const out = path.join(REPO_ROOT, 'eval', 'results', 'depth-parity-dev.json');
  if (fs.existsSync(out)) throw new Error(`${out} exists; parity results are never overwritten`);
  const split = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'eval', 'split.json'), 'utf8'));
  const ids = split.dev.slice(0, 10);
  const dir = uiebDir();
  const page = await openModelPage();
  const rows = [];
  try {
    for (const id of ids) {
      const img = decodeFile(path.join(dir, ...SETS.raw.split('/'), id + '.png'));
      const nd = await depthFromImage(img);
      const bd = await browserDepth(page, img);
      if (nd.width !== bd.width || nd.height !== bd.height) throw new Error(`${id}: output sizes differ`);
      const an = analyse(img);
      const small = downscale(img, 512);
      const fn = depthEstimate(small, nd, an.background), fb = depthEstimate(small, bd, an.background);
      rows.push({
        id, w: img.width, h: img.height, depthW: nd.width, depthH: nd.height,
        spearman: spearman(nd.data, bd.data), pearson: pearson(nd.data, bd.data), browserMs: Math.round(bd.ms),
        fitUsedNode: fn.used, fitUsedBrowser: fb.used,
        betaRGNode: fn.used ? fn.beta[0] / fn.beta[1] : null, betaRGBrowser: fb.used ? fb.beta[0] / fb.beta[1] : null,
      });
      console.log(`${id}: spearman ${rows.at(-1).spearman.toFixed(4)} pearson ${rows.at(-1).pearson.toFixed(4)} fit ${fn.used}/${fb.used}`);
    }
  } finally { await page.close(); }
  const sp = rows.map((r) => r.spearman);
  const res = {
    check: 'depth parity, browser WASM worker versus Node CPU, identical decoded RGBA and identical input tensor code', passMark: `Spearman >= ${PARITY_MIN_SPEARMAN} on every image (eval-plan 9.4)`,
    pass: sp.every((s) => s >= PARITY_MIN_SPEARMAN), minSpearman: Math.min(...sp), meanSpearman: sp.reduce((a, b) => a + b, 0) / sp.length,
    imagesBelow: rows.filter((r) => r.spearman < PARITY_MIN_SPEARMAN).length, fitDecisionAgreement: rows.filter((r) => r.fitUsedNode === r.fitUsedBrowser).length,
    n: rows.length, depthFileSha256: depthFileSha256(), libs: { ...(await versions()), browser: page.d.version, onnxruntimeWeb: '1.22.0-dev.20250409-89f8206ba4 (bundled in transformers.js 3.8.1)' },
    machine: { cpu: os.cpus()[0]?.model, platform: `${os.platform()} ${os.release()}` }, installMs: Math.round(page.installMs), when: new Date().toISOString(), rows,
  };
  fs.writeFileSync(out, JSON.stringify(res, null, 1) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ pass: res.pass, minSpearman: res.minSpearman, meanSpearman: res.meanSpearman, fitDecisionAgreement: res.fitDecisionAgreement }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.stack || e); process.exit(1); });
