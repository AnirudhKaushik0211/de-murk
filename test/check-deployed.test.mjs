// check-deployed.mjs must size model files by the decoded bytes received, not by Content-Length (GitHub Pages gzips responses).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';

const body = Buffer.alloc(200000, 7); // compresses far below its size
const manifest = { v: 1, modelsBase: 'models/', models: [{ id: 'm', files: [{ path: 'm.bin', size: body.length, parts: [{ path: 'm.bin.part00', size: body.length }] }] }] };

function serve(partSize) {
  const server = http.createServer((req, res) => {
    const gz = /gzip/.test(req.headers['accept-encoding'] || '');
    const send = (buf, type) => {
      const headers = { 'content-type': type, vary: 'Accept-Encoding' };
      if (gz) { buf = zlib.gzipSync(buf); headers['content-encoding'] = 'gzip'; }
      headers['content-length'] = buf.length;
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : buf);
    };
    if (req.url.endsWith('build-manifest.json')) return send(Buffer.from(JSON.stringify({ buildHash: 'x', files: {} })), 'application/json');
    if (req.url.endsWith('manifest.json')) return send(Buffer.from(JSON.stringify({ ...manifest, modelsBase: '/' })), 'application/json');
    if (req.url.endsWith('m.bin.part00')) return send(partSize === body.length ? body : body.subarray(0, partSize), 'application/octet-stream');
    send(Buffer.from('{}'), 'application/json');
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}
const run = (url) => new Promise((resolve) => {
  const p = spawn(process.execPath, ['scripts/check-deployed.mjs', url, url], { cwd: new URL('..', import.meta.url) });
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', () => resolve(out));
});

test('model part sizes are checked on decoded bytes when the server gzips', async () => {
  const s = await serve(body.length);
  try {
    const out = await run(`http://127.0.0.1:${s.address().port}/`);
    assert.match(out, /PASS {2}all 1 model files or parts are served anonymously/);
  } finally { s.close(); }
});

test('a model part with the wrong decoded size still fails', async () => {
  const s = await serve(body.length - 1);
  try {
    const out = await run(`http://127.0.0.1:${s.address().port}/`);
    assert.match(out, /FAIL {2}all 1 model files/);
  } finally { s.close(); }
});

