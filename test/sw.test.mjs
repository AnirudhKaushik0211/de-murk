import test from 'node:test';
import assert from 'node:assert/strict';

// Load sw.js with a fake service worker global and drive its fetch handler.
const listeners = {};
const posted = [];
globalThis.self = {
  location: { origin: 'https://user.example.test', href: 'https://user.example.test/underwater-enhancer/sw.js' },
  addEventListener: (type, fn) => { listeners[type] = fn; },
  skipWaiting: () => { listeners.skipped = true; },
  clients: { claim: () => Promise.resolve(), matchAll: async () => [{ postMessage: (m) => posted.push(m) }] },
  caches: {
    match: async (url, o) => { cacheCalls.push([url, o && o.cacheName]); if (o && o.cacheName === 'uwe-models-v1') return url.endsWith('/models/a.onnx') ? new Response('cached') : undefined; return shell.get(url); },
    open: async (name) => ({ put: async (url, res) => { if (name.startsWith('uwe-shell-')) shell.set(url, res); } }),
    keys: async () => ['uwe-models-v1', 'uwe-shell-vold', 'uwe-shell-vdev', 'other-app'],
    delete: async (n) => { deleted.push(n); return true; },
  },
};
const cacheCalls = [];
const shell = new Map();
const deleted = [];
await import('../sw.js');

function fire(url, destination = 'empty', extra = {}) {
  const out = { responded: null, waits: [] };
  listeners.fetch({
    request: { url, destination, ...extra },
    respondWith: (r) => { out.responded = r; },
    waitUntil: (p) => out.waits.push(p),
  });
  return out;
}

test('install skips waiting; activate claims clients', async () => {
  // no build-manifest.json (an unbuilt tree): the install step does not fail and the worker still takes over
  globalThis.fetch = async () => new Response('', { status: 404 });
  let installing;
  listeners.install({ waitUntil: (p) => { installing = p; } });
  await installing;
  assert.equal(listeners.skipped, true);
  let waited;
  listeners.activate({ waitUntil: (p) => { waited = p; } });
  await waited;
});

test('allowed same-origin app requests are not answered by the worker', () => {
  const r = fire('https://user.example.test/underwater-enhancer/src/ui/app.mjs');
  assert.equal(r.responded, null);
});

test('foreign requests get a network error and the page is told', async () => {
  posted.length = 0;
  const r = fire('https://example.com/pixel.gif', 'image');
  assert.ok(r.responded instanceof Response);
  assert.equal(r.responded.type, 'error');
  await Promise.all(r.waits);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].type, 'uwe-blocked');
  assert.equal(posted[0].url, 'https://example.com/pixel.gif');
  assert.equal(posted[0].destination, 'image');
});

test('other project on the same origin, userinfo and data: are blocked', () => {
  for (const u of ['https://user.example.test/other-project/a.js', 'https://user.example.test@example.com/underwater-enhancer/a.js', 'data:text/plain,hi']) {
    assert.equal(fire(u).responded.type, 'error', u);
  }
});
test('M8: a GET under vendor/ or models/ is answered from uwe-models-v1 when stored there; Range requests and other paths are not touched', async () => {
  const base = 'https://user.example.test/underwater-enhancer/';
  const hdr = (range) => ({ has: (k) => k === 'range' && range });
  const hit = fire(base + 'models/a.onnx', 'empty', { method: 'GET', headers: hdr(false) });
  assert.ok(hit.responded);
  assert.equal(await (await hit.responded).text(), 'cached');
  assert.deepEqual(cacheCalls.at(-1), [base + 'models/a.onnx', 'uwe-models-v1']);
  assert.equal(fire(base + 'models/a.onnx', 'empty', { method: 'GET', headers: hdr(true) }).responded, null, 'Range requests go to the network');
  assert.equal(fire(base + 'vendor/x.mjs', 'script', { method: 'POST', headers: hdr(false) }).responded, null);
});
test('M8 and M10: the shell lookup never touches Range requests, POST or foreign URLs', () => {
  const base = 'https://user.example.test/underwater-enhancer/';
  const hdr = (range) => ({ has: (k) => k === 'range' && range });
  assert.equal(fire(base + 'src/ui/app.mjs', 'script', { method: 'GET', headers: hdr(true) }).responded, null);
  assert.equal(fire(base + 'src/ui/app.mjs', 'script', { method: 'POST', headers: hdr(false) }).responded, null);
});
test('M10: the install step stores every file in build-manifest.json except vendor/ in uwe-shell-v<build>, and the root URL is the page', async () => {
  const base = 'https://user.example.test/underwater-enhancer/';
  const files = { 'index.html': 'page', 'results.html': 'results', 'css/app.css': 'css', 'src/ui/app.mjs': 'js', 'sw.js': 'sw', 'vendor/big.wasm': 'big' };
  const asked = [];
  globalThis.fetch = async (req) => {
    const u = typeof req === 'string' ? req : req.url;
    asked.push(u);
    if (u === base + 'build-manifest.json') return new Response(JSON.stringify({ files: Object.fromEntries(Object.keys(files).map((f) => [f, {}])) }));
    const rel = u.slice(base.length);
    return rel in files ? new Response(files[rel]) : new Response('', { status: 404 });
  };
  shell.clear();
  const sw = await import('../sw.js');
  assert.equal(await sw.precacheShell(), true);
  assert.deepEqual([...shell.keys()].sort(), [base, base + 'css/app.css', base + 'index.html', base + 'results.html', base + 'src/ui/app.mjs', base + 'sw.js'].sort());
  assert.ok(!asked.some((u) => u.includes('vendor/')), 'vendor/ is not part of the shell');
  assert.equal(sw.SHELL_CACHE, 'uwe-shell-v' + sw.BUILD);
  // the cache-first answer
  const hit = fire(base + 'results.html', 'document', { method: 'GET', headers: { has: () => false } });
  assert.equal(await (await hit.responded).text(), 'results');
  assert.deepEqual(cacheCalls.at(-1), [base + 'results.html', sw.SHELL_CACHE]);
  // a file that is not in the shell, and vendor/ files, go on to the network
  const other = fire(base + 'src/new.mjs', 'script', { method: 'GET', headers: { has: () => false } });
  assert.equal(await (await other.responded).status, 404);
});
test('M10: a failed shell file makes precacheShell reject, so the install step falls back to no offline shell', async () => {
  const base = 'https://user.example.test/underwater-enhancer/';
  globalThis.fetch = async (req) => (req.url === base + 'build-manifest.json' ? new Response(JSON.stringify({ files: { 'index.html': {} } })) : new Response('', { status: 500 }));
  const sw = await import('../sw.js');
  await assert.rejects(sw.precacheShell());
});
test('M10: activate deletes older uwe-shell- caches only', async () => {
  deleted.length = 0;
  const sw = await import('../sw.js');
  await sw.dropOldShells();
  assert.deepEqual(deleted, ['uwe-shell-vold', 'uwe-shell-vdev'].filter((n) => n !== sw.SHELL_CACHE));
});
