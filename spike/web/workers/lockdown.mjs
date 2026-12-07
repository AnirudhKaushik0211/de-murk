// M0 spike version of design 14 layer 3 (workers/lockdown.mjs). First import of every worker entry.
// Replaces fetch, XMLHttpRequest, WebSocket, EventSource, importScripts and sendBeacon with wrappers that allow only same-origin allowlisted paths.
// Installed non-writable and non-configurable. Disabled for the "SW layer alone" test with ?lock=off in the worker URL.
// Every call is reported on BroadcastChannel 'uwe-lock' so the spike can compare what libraries asked for with what the server and service worker saw.
const OFF = /[?&]lock=off\b/.test(self.location.search);
const PREFIXES = ['/app/', '/vendor/', '/models/', '/data/']; // /data/ = spike test images only (product images come from file inputs) // net-allowlist for the spike: app path, vendored libraries, models base
const bc = new BroadcastChannel('uwe-lock');
const who = self.name || 'worker';
const allow = (raw) => {
  let u; try { u = new URL(String(raw && raw.url ? raw.url : raw), self.location.href); } catch (e) { return { ok: false, url: String(raw) }; }
  return { ok: u.origin === self.location.origin && PREFIXES.some((p) => u.pathname.startsWith(p)), url: u.href };
};
const report = (api, url, ok) => { try { bc.postMessage({ type: 'lock', who, api, url, ok }); } catch (e) { /* ignore */ } };
const lock = (name, value) => Object.defineProperty(self, name, { value, writable: false, configurable: false, enumerable: false });
if (!OFF) {
  const origFetch = self.fetch.bind(self);
  lock('fetch', function fetch(input, init) {
    const a = allow(input); report('fetch', a.url, a.ok);
    if (!a.ok) return Promise.reject(new TypeError('uwe-blocked'));
    return origFetch(input, init);
  });
  const OrigXHR = self.XMLHttpRequest;
  if (OrigXHR) {
    class GuardedXHR extends OrigXHR {
      open(method, url, ...rest) { const a = allow(url); report('xhr', a.url, a.ok); if (!a.ok) throw new TypeError('uwe-blocked'); return super.open(method, url, ...rest); }
    }
    lock('XMLHttpRequest', GuardedXHR);
  }
  for (const n of ['WebSocket', 'EventSource']) {
    if (self[n]) lock(n, function () { report(n, String(arguments[0]), false); throw new TypeError('uwe-blocked'); });
  }
  if (self.navigator && self.navigator.sendBeacon) {
    try { Object.defineProperty(self.navigator, 'sendBeacon', { value: (u) => { report('sendBeacon', String(u), false); throw new TypeError('uwe-blocked'); }, writable: false, configurable: false }); } catch (e) { /* ignore */ }
  }
  // M0 finding: WebLLM downloads shards with Cache.prototype.add(url), which fetches internally and never calls self.fetch. Wrap add/addAll too (?lock=nocache skips this, to reproduce the gap).
  if (self.Cache && !/[?&]lock=nocache\b/.test(self.location.search)) {
    const P = self.Cache.prototype; const oAdd = P.add, oAll = P.addAll;
    Object.defineProperty(P, 'add', { value: function add(req) { const a = allow(req); report('Cache.add', a.url, a.ok); if (!a.ok) return Promise.reject(new TypeError('uwe-blocked')); return oAdd.call(this, req); }, writable: false, configurable: false });
    Object.defineProperty(P, 'addAll', { value: function addAll(reqs) { for (const r of reqs) { const a = allow(r); report('Cache.addAll', a.url, a.ok); if (!a.ok) return Promise.reject(new TypeError('uwe-blocked')); } return oAll.call(this, reqs); }, writable: false, configurable: false });
  }
  if (typeof self.importScripts === 'function') {
    const orig = self.importScripts.bind(self);
    lock('importScripts', (...urls) => { for (const u of urls) { const a = allow(u); report('importScripts', a.url, a.ok); if (!a.ok) throw new TypeError('uwe-blocked'); } return orig(...urls); });
  }
}
self.__uweLockdown = { off: OFF, prefixes: PREFIXES };

