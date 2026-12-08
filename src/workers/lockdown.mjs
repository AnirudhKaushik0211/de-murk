// Worker lockdown (design 14, layer 3). First import of every worker entry file (enforced by scripts/check-imports.mjs).
// Replaces fetch, XMLHttpRequest, WebSocket, EventSource, importScripts, navigator.sendBeacon and Cache.prototype.add/addAll with wrappers that allow only
// same-origin URLs under the app path (src/net-allowlist.mjs). Wrappers are non-writable and non-configurable, so a library cannot put the original back.
// M0 finding: WebLLM fetches shards through Cache.prototype.add(url), which never calls self.fetch, so add and addAll are wrapped too.
// Blocked calls throw TypeError('uwe-blocked') and post {type:'uwe-blocked', api, url} to the page.
import { makeAllowlist, appPathFromModuleUrl, modelsPathFor } from '../net-allowlist.mjs';
import { MODELS_BASE } from '../hosting.mjs';

const BLOCKED = 'uwe-blocked';

export function installLockdown(scope, { origin, appPath, modelsPath = null, report } = {}) {
  const list = makeAllowlist({ origin, appPath, modelsPath });
  const base = origin + '/';
  const say = (api, url, reason) => {
    try { if (report) report({ type: BLOCKED, api, url, reason }); } catch (e) { /* reporting must never break the block */ }
  };
  const decide = (api, raw) => {
    const r = list.check(raw, base);
    if (!r.ok) say(api, r.url, r.reason);
    return r.ok;
  };
  const lock = (target, name, value) => Object.defineProperty(target, name, { value, writable: false, configurable: false, enumerable: false });

  if (typeof scope.fetch === 'function') {
    const orig = scope.fetch.bind(scope);
    lock(scope, 'fetch', function fetch(input, init) {
      if (!decide('fetch', input)) return Promise.reject(new TypeError(BLOCKED));
      return orig(input, init);
    });
  }
  if (typeof scope.XMLHttpRequest === 'function') {
    const Orig = scope.XMLHttpRequest;
    class GuardedXHR extends Orig {
      open(method, url, ...rest) {
        if (!decide('xhr', url)) throw new TypeError(BLOCKED);
        return super.open(method, url, ...rest);
      }
    }
    lock(scope, 'XMLHttpRequest', GuardedXHR);
  }
  // The app has no use for sockets or event streams at all, so these are blocked for every URL.
  for (const name of ['WebSocket', 'EventSource']) {
    if (scope[name]) lock(scope, name, function () { say(name, String(arguments[0]), 'api'); throw new TypeError(BLOCKED); });
  }
  if (scope.navigator && typeof scope.navigator.sendBeacon === 'function') {
    try { lock(scope.navigator, 'sendBeacon', (url) => { say('sendBeacon', String(url), 'api'); throw new TypeError(BLOCKED); }); } catch (e) { /* not configurable on this platform */ }
  }
  if (typeof scope.importScripts === 'function') {
    const orig = scope.importScripts.bind(scope);
    lock(scope, 'importScripts', (...urls) => {
      for (const u of urls) if (!decide('importScripts', u)) throw new TypeError(BLOCKED);
      return orig(...urls);
    });
  }
  if (scope.Cache && scope.Cache.prototype) {
    const P = scope.Cache.prototype;
    const oAdd = P.add;
    const oAll = P.addAll;
    if (typeof oAdd === 'function') {
      lock(P, 'add', function add(request) {
        if (!decide('Cache.add', request)) return Promise.reject(new TypeError(BLOCKED));
        return oAdd.call(this, request);
      });
    }
    if (typeof oAll === 'function') {
      lock(P, 'addAll', function addAll(requests) {
        const items = Array.from(requests);
        for (const r of items) if (!decide('Cache.addAll', r)) return Promise.reject(new TypeError(BLOCKED));
        return oAll.call(this, items);
      });
    }
  }
  return { list };
}

const isWorker = typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope;
if (isWorker) {
  installLockdown(self, {
    origin: self.location.origin,
    appPath: appPathFromModuleUrl(import.meta.url, '../../'),
    modelsPath: modelsPathFor(new URL('../../', import.meta.url), MODELS_BASE), // the models may be hosted next to the app (src/hosting.mjs)
    report: (m) => self.postMessage(m),
  });
  Object.defineProperty(self, '__uweLockdown', { value: true, writable: false, configurable: false });
}
