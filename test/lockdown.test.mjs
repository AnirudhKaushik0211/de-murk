import test from 'node:test';
import assert from 'node:assert/strict';
import { installLockdown } from '../src/workers/lockdown.mjs';

const ORIGIN = 'https://user.example.test';
const APP = '/underwater-enhancer/';
const OK = ORIGIN + APP + 'src/a.mjs';
const BAD = 'https://example.com/x';

// A fake worker global: records what reaches the "network".
function fakeScope() {
  const calls = [];
  const messages = [];
  class Cache {
    add(r) { calls.push(['Cache.add', String(r && r.url ? r.url : r)]); return Promise.resolve(); }
    addAll(rs) { calls.push(['Cache.addAll', rs.map((r) => String(r && r.url ? r.url : r))]); return Promise.resolve(); }
  }
  class XHR { open(m, u) { calls.push(['xhr.open', String(u)]); } }
  class WS { constructor(u) { calls.push(['WebSocket', String(u)]); } }
  class ES { constructor(u) { calls.push(['EventSource', String(u)]); } }
  const scope = {
    fetch: (input) => { calls.push(['fetch', String(input && input.url ? input.url : input)]); return Promise.resolve({ ok: true }); },
    XMLHttpRequest: XHR, WebSocket: WS, EventSource: ES, Cache,
    importScripts: (...u) => { calls.push(['importScripts', u]); },
    navigator: { sendBeacon: (u) => { calls.push(['sendBeacon', u]); return true; } },
  };
  const report = (m) => messages.push(m);
  installLockdown(scope, { origin: ORIGIN, appPath: APP, report });
  return { scope, calls, messages, Cache };
}

const blocked = (e) => e instanceof TypeError && e.message === 'uwe-blocked';

test('fetch: foreign URL is rejected, never reaches the network, and is reported', async () => {
  const { scope, calls, messages } = fakeScope();
  await assert.rejects(scope.fetch(BAD), blocked);
  assert.equal(calls.length, 0);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'uwe-blocked');
  assert.equal(messages[0].api, 'fetch');
  assert.equal(messages[0].url, BAD);
});

test('fetch: same-origin app URL passes; Request-like objects are judged by their url', async () => {
  const { scope, calls } = fakeScope();
  await scope.fetch(OK);
  await scope.fetch({ url: OK });
  await assert.rejects(scope.fetch({ url: BAD }), blocked);
  assert.deepEqual(calls.map((c) => c[0]), ['fetch', 'fetch']);
});

test('fetch: other project path on the same origin, userinfo and protocol-relative forms are rejected', async () => {
  const { scope, calls } = fakeScope();
  for (const u of [ORIGIN + '/other/a.js', 'https://user.example.test@example.com/', '//example.com' + APP, 'data:text/plain,x', 'blob:' + ORIGIN + '/abc']) {
    await assert.rejects(scope.fetch(u), blocked, u);
  }
  assert.equal(calls.length, 0);
});

test('XMLHttpRequest: open() on a foreign URL throws, same-origin passes', () => {
  const { scope, calls } = fakeScope();
  const x = new scope.XMLHttpRequest();
  assert.throws(() => x.open('GET', BAD), blocked);
  x.open('GET', OK);
  assert.deepEqual(calls, [['xhr.open', OK]]);
});

test('WebSocket and EventSource are blocked for every URL, including same-origin', () => {
  const { scope, calls } = fakeScope();
  assert.throws(() => new scope.WebSocket('wss://example.com/'), blocked);
  assert.throws(() => new scope.WebSocket(OK.replace('https', 'wss')), blocked);
  assert.throws(() => new scope.EventSource(OK), blocked);
  assert.equal(calls.length, 0);
});

test('sendBeacon and importScripts', () => {
  const { scope, calls } = fakeScope();
  assert.throws(() => scope.navigator.sendBeacon(BAD, 'x'), blocked);
  assert.throws(() => scope.importScripts(OK, BAD), blocked);
  scope.importScripts(OK);
  assert.deepEqual(calls, [['importScripts', [OK]]]);
});

// M0 regression: WebLLM used Cache.prototype.add(url), which bypassed the fetch wrapper (0 of 12 requests were seen).
test('Cache.add: foreign URL is rejected and never reaches the original; same-origin passes', async () => {
  const { scope, calls, messages, Cache } = fakeScope();
  const cache = new Cache();
  await assert.rejects(cache.add(BAD), blocked);
  await assert.rejects(cache.add({ url: BAD }), blocked);
  assert.equal(calls.length, 0);
  assert.equal(messages.at(-1).api, 'Cache.add');
  await cache.add(OK);
  assert.deepEqual(calls, [['Cache.add', OK]]);
  assert.ok(scope.Cache);
});

test('Cache.addAll: one foreign URL rejects the whole batch before anything is fetched', async () => {
  const { calls, messages, Cache } = fakeScope();
  const cache = new Cache();
  await assert.rejects(cache.addAll([OK, BAD]), blocked);
  assert.equal(calls.length, 0);
  assert.equal(messages.at(-1).api, 'Cache.addAll');
  assert.equal(messages.at(-1).url, BAD);
  await cache.addAll([OK, ORIGIN + APP + 'b.mjs']);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][1], [OK, ORIGIN + APP + 'b.mjs']);
});

test('wrappers cannot be reassigned or redefined (strict mode)', () => {
  const { scope, Cache } = fakeScope();
  const wrapped = scope.fetch;
  assert.throws(() => { scope.fetch = () => 'original'; }, TypeError);
  assert.throws(() => Object.defineProperty(scope, 'fetch', { value: () => 'original' }), TypeError);
  assert.throws(() => { Cache.prototype.add = () => 'original'; }, TypeError);
  assert.throws(() => Object.defineProperty(Cache.prototype, 'addAll', { value: () => 1 }), TypeError);
  assert.throws(() => { scope.XMLHttpRequest = class {}; }, TypeError);
  assert.equal(scope.fetch, wrapped);
  for (const [o, n] of [[scope, 'fetch'], [scope, 'XMLHttpRequest'], [scope, 'WebSocket'], [scope, 'EventSource'], [scope, 'importScripts'], [Cache.prototype, 'add'], [Cache.prototype, 'addAll'], [scope.navigator, 'sendBeacon']]) {
    const d = Object.getOwnPropertyDescriptor(o, n);
    assert.equal(d.writable, false, n);
    assert.equal(d.configurable, false, n);
  }
});

test('a throwing reporter does not stop the block', async () => {
  const scope = { fetch: () => Promise.resolve(1) };
  installLockdown(scope, { origin: ORIGIN, appPath: APP, report: () => { throw new Error('boom'); } });
  await assert.rejects(scope.fetch(BAD), blocked);
});
