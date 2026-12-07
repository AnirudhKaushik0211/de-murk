'use strict';
// M0 spike static server. Binds 127.0.0.1 ONLY (never a wildcard address). Supports HTTP Range in two modes: range=true (206 + Accept-Ranges) and range=false (Range ignored, 200 whole body).
// Routes: /app/* -> spike/web, /vendor/transformers/* and /vendor/web-llm/* -> node_modules, /models/* -> spike/models, /data/* -> spike/data, /__requests -> request log (JSON).
// A request URL with ?csp=<name> gets the named Content-Security-Policy header (used to learn what the libraries need).
const http = require('http');
const fs = require('fs');
const path = require('path');
const SPIKE = path.join(__dirname, '..');
const ROUTES = {
  '/app/': path.join(SPIKE, 'web'),
  '/vendor/transformers/': path.join(SPIKE, 'node_modules', '@huggingface', 'transformers', 'dist'),
  '/vendor/ort/': path.join(SPIKE, 'node_modules', 'onnxruntime-web', 'dist'),
  '/vendor/web-llm/': path.join(SPIKE, 'node_modules', '@mlc-ai', 'web-llm', 'lib'),
  '/models/': path.join(SPIKE, 'models'),
  '/data/': path.join(SPIKE, 'data'),
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.bin': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.map': 'application/json' };
const CSPS = {
  // what the design's meta CSP says for the page (section 14)
  page: "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; font-src 'none'; media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; manifest-src 'self'",
  // the same policy as a header on a worker script (what a host that could send headers would give workers)
  worker: "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'",
  workerBlob: "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'",
  workerNoWasmEval: "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'",
  workerUnsafeEval: "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'; worker-src 'self'; connect-src 'self'",
};

function start(opts) {
  opts = opts || {};
  const range = opts.range !== false;
  const log = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const entry = { method: req.method, path: u.pathname, range: req.headers.range || null, status: 0, bytes: 0 };
    const done = (status, headers, body) => {
      entry.status = status; entry.bytes = body ? body.length : 0; log.push(entry);
      res.writeHead(status, headers); res.end(body);
    };
    if (u.pathname === '/__requests') { const b = Buffer.from(JSON.stringify(log)); res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(b); }
    if (u.pathname === '/__reset') { log.length = 0; return done(200, { 'content-type': 'text/plain' }, Buffer.from('ok')); }
    if (u.pathname === '/') return done(302, { location: '/app/index.html' });
    let file = null;
    for (const [prefix, root] of Object.entries(ROUTES)) {
      if (u.pathname.startsWith(prefix)) {
        let rel; try { rel = decodeURIComponent(u.pathname.slice(prefix.length)); } catch (e) { return done(400, {}, null); }
        const full = path.resolve(root, rel);
        if (full !== root && !full.startsWith(root + path.sep)) return done(403, {}, null);
        file = full; break;
      }
    }
    if (!file) return done(404, { 'content-type': 'text/plain' }, Buffer.from('not found'));
    let st; try { st = fs.statSync(file); } catch (e) { return done(404, { 'content-type': 'text/plain' }, Buffer.from('not found')); }
    if (!st.isFile()) return done(404, { 'content-type': 'text/plain' }, Buffer.from('not found'));
    const headers = { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
    const cspName = u.searchParams.get('csp');
    if (cspName && CSPS[cspName]) headers['content-security-policy'] = CSPS[cspName];
    if (range) headers['accept-ranges'] = 'bytes';
    let start = 0, end = st.size - 1, status = 200;
    const m = range && req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (m) {
      if (m[1] === '' && m[2] !== '') { start = Math.max(0, st.size - Number(m[2])); }
      else { start = Number(m[1]); if (m[2] !== '') end = Math.min(end, Number(m[2])); }
      if (start > end || start >= st.size) { entry.status = 416; log.push(entry); res.writeHead(416, { 'content-range': 'bytes */' + st.size }); return res.end(); }
      status = 206; headers['content-range'] = `bytes ${start}-${end}/${st.size}`;
    }
    headers['content-length'] = String(end - start + 1);
    entry.status = status; entry.bytes = end - start + 1; log.push(entry);
    res.writeHead(status, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file, { start, end }).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    // 127.0.0.1 only. Port 0 lets the OS pick a free port.
    server.listen(opts.port || 0, '127.0.0.1', () => resolve({ server, port: server.address().port, address: server.address().address, origin: 'http://127.0.0.1:' + server.address().port, log, close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }) }));
  });
}
module.exports = { start, CSPS };
if (require.main === module) {
  const port = Number(process.argv[2] || 8765);
  start({ port, range: process.argv[3] !== 'norange' }).then((s) => console.log('listening on ' + s.address + ':' + s.port));
}


