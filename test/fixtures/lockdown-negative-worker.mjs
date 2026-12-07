import '../../src/workers/lockdown.mjs';
// Test-only worker (never shipped). Imports the lockdown first, then tries every blocked path against a foreign host and reports what happened.
// Used by scripts/smoke.mjs for the negative network tests of design 14 (c) and (e), plus the Cache.add case found in M0.
const FOREIGN = 'https://example.com/';
const attempt = async (name, fn) => {
  try { await fn(); return { name, blocked: false }; } catch (e) { return { name, blocked: String(e && e.message) === 'uwe-blocked', error: String(e && e.message) }; }
};
self.onmessage = async () => {
  const results = [];
  results.push(await attempt('fetch', () => fetch(FOREIGN)));
  results.push(await attempt('xhr', () => { const x = new XMLHttpRequest(); x.open('GET', FOREIGN); x.send(); }));
  results.push(await attempt('websocket', () => new WebSocket('wss://example.com/')));
  results.push(await attempt('eventsource', () => new EventSource(FOREIGN)));
  results.push(await attempt('sendBeacon', () => { if (!navigator.sendBeacon(FOREIGN, 'x')) throw new Error('beacon refused'); }));
  results.push(await attempt('Cache.add', async () => { const c = await caches.open('uwe-negative-test'); await c.add(FOREIGN); }));
  results.push(await attempt('Cache.addAll', async () => { const c = await caches.open('uwe-negative-test'); await c.addAll([FOREIGN]); }));
  results.push(await attempt('importScripts-or-import', () => import('https://example.com/x.mjs')));
  // replacement attempts must fail and leave the wrapper in place
  const wrapped = self.fetch;
  let reassigned = false;
  try { self.fetch = () => 'original'; reassigned = self.fetch !== wrapped; } catch (e) { reassigned = false; }
  let redefined = false;
  try { Object.defineProperty(self, 'fetch', { value: () => 'original' }); redefined = self.fetch !== wrapped; } catch (e) { redefined = false; }
  let cacheReplaced = false;
  try { Cache.prototype.add = () => 'original'; cacheReplaced = true; } catch (e) { cacheReplaced = false; }
  const afterReplace = await attempt('fetch-after-replace', () => fetch(FOREIGN));
  caches.delete('uwe-negative-test').catch(() => {});
  self.postMessage({ type: 'negative-result', results, reassigned, redefined, cacheReplaced, afterReplace, lockdownMarker: self.__uweLockdown === true });
};
