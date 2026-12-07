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
};
await import('../sw.js');

function fire(url, destination = 'empty') {
  const out = { responded: null, waits: [] };
  listeners.fetch({
    request: { url, destination },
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
