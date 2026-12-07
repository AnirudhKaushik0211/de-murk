import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createServer, HOST } from '../scripts/serve.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uwe-serve-'));
fs.mkdirSync(path.join(root, 'src'));
fs.mkdirSync(path.join(root, 'secret'));
fs.writeFileSync(path.join(root, 'index.html'), '<h1>hi</h1>');
fs.writeFileSync(path.join(root, 'src', 'big.bin'), Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251)));
fs.writeFileSync(path.join(root, 'src', 'empty.txt'), '');
fs.writeFileSync(path.join(root, 'src', '.hidden'), 'x');
fs.writeFileSync(path.join(root, 'secret', 'a.txt'), 'nope');

// Raw request so the Host header and odd paths are sent exactly as given.
function get(s, p, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: s.port, path: p, method, headers, setHost: !('host' in headers) }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('binds 127.0.0.1 only', async () => {
  const s = await createServer({ root });
  try {
    assert.equal(HOST, '127.0.0.1');
    assert.equal(s.address, '127.0.0.1');
    assert.equal(s.server.address().address, '127.0.0.1');
    assert.equal(s.server.address().family, 'IPv4');
  } finally { await s.close(); }
});

test('serves the index, sets nosniff and no-store, rejects other methods', async () => {
  const s = await createServer({ root });
  try {
    const r = await get(s, '/');
    assert.equal(r.status, 200);
    assert.equal(r.body.toString(), '<h1>hi</h1>');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.match(r.headers['content-type'], /text\/html/);
    assert.equal((await get(s, '/', { method: 'POST' })).status, 405);
    const h = await get(s, '/src/big.bin', { method: 'HEAD' });
    assert.equal(h.status, 200);
    assert.equal(h.headers['content-length'], '1000');
    assert.equal(h.body.length, 0);
  } finally { await s.close(); }
});

test('Range: 206 with Content-Range, suffix ranges, open-ended ranges, 416, and Accept-Ranges', async () => {
  const s = await createServer({ root });
  try {
    const full = fs.readFileSync(path.join(root, 'src', 'big.bin'));
    const a = await get(s, '/src/big.bin', { headers: { range: 'bytes=10-19' } });
    assert.equal(a.status, 206);
    assert.equal(a.headers['content-range'], 'bytes 10-19/1000');
    assert.equal(a.headers['accept-ranges'], 'bytes');
    assert.deepEqual(a.body, full.subarray(10, 20));
    const b = await get(s, '/src/big.bin', { headers: { range: 'bytes=990-' } });
    assert.equal(b.status, 206);
    assert.deepEqual(b.body, full.subarray(990));
    const c = await get(s, '/src/big.bin', { headers: { range: 'bytes=-5' } });
    assert.equal(c.headers['content-range'], 'bytes 995-999/1000');
    assert.deepEqual(c.body, full.subarray(995));
    const d = await get(s, '/src/big.bin', { headers: { range: 'bytes=900-5000' } });
    assert.equal(d.headers['content-range'], 'bytes 900-999/1000');
    const e = await get(s, '/src/big.bin', { headers: { range: 'bytes=1000-' } });
    assert.equal(e.status, 416);
    assert.equal(e.headers['content-range'], 'bytes */1000');
    const f = await get(s, '/src/big.bin');
    assert.equal(f.status, 200);
    assert.equal(f.body.length, 1000);
    const g = await get(s, '/src/big.bin', { headers: { range: 'bytes=0-1,5-6' } });
    assert.equal(g.status, 200, 'multi-range is answered with the whole file');
    assert.equal((await get(s, '/src/empty.txt')).status, 200);
  } finally { await s.close(); }
});

test('only allowlisted top-level names, no dotfiles, no traversal, no foreign Host header', async () => {
  const s = await createServer({ root });
  try {
    assert.equal((await get(s, '/secret/a.txt')).status, 404);
    assert.equal((await get(s, '/src/.hidden')).status, 404);
    assert.equal((await get(s, '/src/../secret/a.txt')).status, 404);
    assert.ok([403, 404].includes((await get(s, '/src/%2e%2e/secret/a.txt')).status));
    assert.equal((await get(s, '/src/..%2fsecret%2fa.txt')).status, 404);
    assert.equal((await get(s, '/src/..%5Csecret/a.txt')).status, 400);
    assert.equal((await get(s, '/src/%00')).status, 400);
    assert.equal((await get(s, '/src/missing.js')).status, 404);
    assert.equal((await get(s, '/', { headers: { host: 'evil.example.com' } })).status, 403);
    assert.equal((await get(s, '/', { headers: { host: 'localhost:' + s.port } })).status, 200);
  } finally { await s.close(); }
});

test('fixtures are served only when asked for', async () => {
  const off = await createServer({ root });
  const on = await createServer({ root, fixtures: true });
  try {
    assert.equal((await get(off, '/__fixtures/no-lockdown-worker.mjs')).status, 404);
    assert.equal((await get(on, '/__fixtures/no-lockdown-worker.mjs')).status, 200);
  } finally { await off.close(); await on.close(); }
});
