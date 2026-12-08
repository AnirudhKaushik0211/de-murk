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
  caches: { match: async (url, o) => { cacheCalls.push([url, o && o.cacheName]); return url.endsWith('/models/a.onnx') ? new Response('cached') : undefined; } },
};
const cacheCalls = [];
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
  listeners.install();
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
  assert.equal(fire(base + 'src/ui/app.mjs', 'script', { method: 'GET', headers: hdr(false) }).responded, null, 'app files are not cached in M8');
  assert.equal(fire(base + 'vendor/x.mjs', 'script', { method: 'POST', headers: hdr(false) }).responded, null);
});
