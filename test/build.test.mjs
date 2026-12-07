import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build, scanDist } from '../scripts/build.mjs';
import { fetchAssets } from '../scripts/fetch-assets.mjs';
import { verifyAssets } from '../scripts/verify-assets.mjs';
import { CSP } from '../src/csp.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('index.html carries exactly the CSP from src/csp.mjs; connect-src is self only (AC-03)', () => {
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html);
  assert.ok(m);
  assert.equal(m[1], CSP);
  assert.match(CSP, /(^|; )connect-src 'self'(;|$)/);
  assert.match(CSP, /script-src 'self' 'wasm-unsafe-eval'/);
  assert.doesNotMatch(CSP, /blob:|data:|unsafe-inline|\*/);
  assert.doesNotMatch(CSP.replace("'wasm-unsafe-eval'", ''), /unsafe-eval/);
});

test('build copies shipped files, writes a manifest, passes the scan, and leaves test fixtures out', async () => {
  const out = tmp('uwe-dist-');
  const r = await build({ outDir: out });
  assert.deepEqual(r.problems, []);
  const names = Object.keys(r.manifest.files);
  assert.ok(names.includes('index.html') && names.includes('sw.js') && names.includes('src/workers/lockdown.mjs'));
  assert.ok(!names.some((n) => n.startsWith('test/') || n.includes('fixtures') || n.startsWith('spike/') || n.startsWith('scripts/')));
  assert.ok(!names.includes('build-manifest.json') || r.manifest.files['build-manifest.json'] === undefined);
  const mf = JSON.parse(fs.readFileSync(path.join(out, 'build-manifest.json'), 'utf8'));
  for (const [rel, meta] of Object.entries(mf.files)) {
    const buf = fs.readFileSync(path.join(out, rel));
    assert.equal(buf.length, meta.size);
    assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), meta.sha256);
  }
  const again = await build({ outDir: out });
  assert.equal(again.manifest.buildHash, r.manifest.buildHash, 'build is reproducible');
});

test('scanDist flags external URLs, inline scripts, inline styles, handlers and a wrong CSP', () => {
  const dir = tmp('uwe-scan-');
  const page = (body, csp = CSP) => `<html><head><meta http-equiv="Content-Security-Policy" content="${csp}"></head><body>${body}</body></html>`;
  const run = (body, csp) => { fs.writeFileSync(path.join(dir, 'index.html'), page(body, csp)); return scanDist(dir, CSP).join('|'); };
  assert.equal(run('<p>ok</p>'), '');
  assert.match(run('<script>alert(1)</script>'), /inline script/);
  assert.match(run('<p style="color:red">x</p>'), /inline style attribute/);
  assert.match(run('<button onclick="x()">x</button>'), /event-handler/);
  assert.match(run('<style>p{}</style>'), /inline style element/);
  assert.match(run('<a href="https://example.com/">x</a>'), /external URL/);
  assert.match(run('<script src="//cdn.test/x.js"></script>'), /non-relative reference/);
  assert.match(run('<p>ok</p>', CSP + '; img-src *'), /CSP meta differs/);
  fs.writeFileSync(path.join(dir, 'a.js'), 'fetch("https://example.com/")');
  assert.match(run('<p>ok</p>'), /a\.js: contains an external URL/);
});

test('the shipped tree has no external URL, inline script or analytics (AC-03 scan on the real build)', async () => {
  const r = await build({ outDir: tmp('uwe-real-') });
  assert.deepEqual(r.problems, []);
});

test('vendoring: fetch-assets copies a pinned local package, writes MANIFEST.json; verify-assets detects tampering', () => {
  const repo = tmp('uwe-vendor-');
  fs.mkdirSync(path.join(repo, 'vendor'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'node_modules', 'fakelib', 'dist'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'node_modules', 'fakelib', 'package.json'), JSON.stringify({ name: 'fakelib', version: '1.2.3' }));
  fs.writeFileSync(path.join(repo, 'node_modules', 'fakelib', 'dist', 'lib.mjs'), 'export const v = 1;\n');
  const cfg = (version) => fs.writeFileSync(path.join(repo, 'vendor', 'assets.json'), JSON.stringify({ sources: [{ name: 'fakelib', package: 'fakelib', version, from: 'dist', to: 'fakelib' }] }));
  cfg('9.9.9');
  assert.throws(() => fetchAssets({ repo }), /installed 1\.2\.3, pinned 9\.9\.9/);
  cfg('1.2.3');
  const r = fetchAssets({ repo });
  assert.deepEqual(Object.keys(r.files), ['fakelib/lib.mjs']);
  assert.deepEqual(verifyAssets({ repo }), []);
  fs.writeFileSync(path.join(repo, 'vendor', 'fakelib', 'lib.mjs'), 'export const v = 2;\n');
  assert.match(verifyAssets({ repo }).join('|'), /SHA-256 mismatch|size/);
  fs.writeFileSync(path.join(repo, 'vendor', 'extra.js'), 'x');
  assert.match(verifyAssets({ repo }).join('|'), /extra\.js: not listed/);
  cfg('1.2.3');
  fs.writeFileSync(path.join(repo, 'vendor', 'assets.json'), JSON.stringify({ sources: [{ name: 'x', package: 'fakelib', version: '1.2.3', from: '../../outside', to: 'x' }] }));
  assert.throws(() => fetchAssets({ repo }), /leaves the package/);
});

test('the committed vendor/ folder verifies (LITE vendors nothing)', () => {
  assert.deepEqual(verifyAssets({ repo: REPO }), []);
});
