// Local static server for development and tests. Binds 127.0.0.1 ONLY: there is no host option and no environment override.
// Supports HTTP Range (single range; 206 and 416) and HEAD. Rejects requests whose Host header is not a loopback name (DNS-rebinding guard).
// Serves only an allowlist of top-level names from the chosen root, never dotfiles. No analytics, no outbound requests.
//   node scripts/serve.mjs [--root <dir>] [--port <n>] [--fixtures]
// --fixtures also serves test/fixtures at /__fixtures/ (used by scripts/smoke.mjs only; the build never copies them).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOST = '127.0.0.1';
const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(here, '..');
const TOP = new Set(['index.html', 'results.html', 'sw.js', 'css', 'src', 'vendor', 'data', 'LICENSE', 'build-manifest.json']);
// Model weights come from a local folder (default <repo>/models, git-ignored) and are served at /models/ whatever the root is.
// Hosting them (a second Pages repository) is a later owner decision.
export const MODELS_DIR = path.join(REPO, 'models');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml',
};
const HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin' };

// range: false answers every request with the whole body (tests the no-Range resume path). log: an array that receives { path, status, range } per request (tests only).
export function createServer({ root = REPO, port = 0, fixtures = false, models = MODELS_DIR, range: rangeOn = true, log = null } = {}) {
  const rootAbs = path.resolve(root);
  const fixturesDir = path.join(REPO, 'test', 'fixtures');
  const server = http.createServer((req, res) => {
    const send = (status, headers, body) => { if (log) log.push({ path: req.url, status, range: req.headers.range || null }); res.writeHead(status, { ...HEADERS, ...headers }); res.end(body); };
    const text = (status, msg) => send(status, { 'content-type': 'text/plain; charset=utf-8' }, msg);
    if (req.method !== 'GET' && req.method !== 'HEAD') return text(405, 'method not allowed');
    const host = String(req.headers.host || '');
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) return text(403, 'bad host');
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch (e) { return text(400, 'bad request'); }
    if (pathname.includes('\0') || pathname.includes('\\')) return text(400, 'bad request');
    if (pathname === '/') pathname = '/index.html';
    let base = rootAbs;
    let rel = pathname.replace(/^\/+/, '');
    if (fixtures && rel.startsWith('__fixtures/')) { base = fixturesDir; rel = rel.slice('__fixtures/'.length); }
    else if (rel.startsWith('models/') && models) { base = path.resolve(models); rel = rel.slice('models/'.length); }
    else if (!TOP.has(rel.split('/')[0])) return text(404, 'not found');
    const parts = rel.split('/');
    if (parts.some((p) => p.startsWith('.'))) return text(404, 'not found');
    const full = path.resolve(base, rel);
    if (full !== base && !full.startsWith(base + path.sep)) return text(403, 'forbidden');
    let st;
    try { st = fs.statSync(full); } catch (e) { return text(404, 'not found'); }
    if (!st.isFile()) return text(404, 'not found');
    const headers = { 'content-type': TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream', 'accept-ranges': 'bytes' };
    let start = 0;
    let end = st.size - 1;
    let status = 200;
    const range = rangeOn ? req.headers.range : undefined;
    if (!rangeOn) delete headers['accept-ranges'];
    if (range && !range.includes(',')) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m && (m[1] !== '' || m[2] !== '')) {
        if (m[1] === '') { start = Math.max(0, st.size - Number(m[2])); }
        else { start = Number(m[1]); if (m[2] !== '') end = Math.min(end, Number(m[2])); }
        if (start > end || start >= st.size) return send(416, { 'content-range': `bytes */${st.size}` }, undefined);
        status = 206;
        headers['content-range'] = `bytes ${start}-${end}/${st.size}`;
      }
    }
    headers['content-length'] = String(st.size === 0 ? 0 : end - start + 1);
    if (log) log.push({ path: req.url, status, range: req.headers.range || null });
    res.writeHead(status, { ...HEADERS, ...headers });
    if (req.method === 'HEAD' || st.size === 0) return res.end();
    fs.createReadStream(full, { start, end }).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, HOST, () => {
      const a = server.address();
      resolve({
        server, port: a.port, address: a.address, origin: `http://${HOST}:${a.port}`,
        close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }),
      });
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  createServer({ root: get('--root', REPO), port: Number(get('--port', 8080)), fixtures: args.includes('--fixtures') })
    .then((s) => console.log(`serving on ${s.address}:${s.port} (loopback only)`));
}
