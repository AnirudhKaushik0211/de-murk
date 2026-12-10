// Service worker (design 6.7 and 14 layer 1): network gate, and (M8) offline use of downloaded models.
// Every request outside the same-origin allowlist is answered with Response.error() and reported to all clients as {type:'uwe-blocked'}.
// Allowed requests are not touched (the original Request goes to the network, so Range headers pass through).
// M8: a GET for a file under vendor/ or models/ that the model manager stored in Cache Storage uwe-models-v1 is answered from that cache, so the
// downloaded models (and the runtime they need) work without the network. Nothing else is cached except the app shell (M10, below).
// M10: offline app shell. The install step reads build-manifest.json (written by scripts/build.mjs, the source of truth) and stores every file except vendor/ in the cache
// uwe-shell-v<build hash>; GET requests for those files are answered cache-first, so the page, Lite and the results page work with the network off. Older uwe-shell- caches are
// deleted on activate. A new build changes the hash that build.mjs stamps into BUILD, so sw.js differs and the browser installs the new worker. Served from an unbuilt tree
// (no build-manifest.json) nothing is cached and every request goes to the network as before. User photos are never fetched, so they are never cached.
// Registered as a module worker so it can share src/net-allowlist.mjs with the lockdown.
import { makeAllowlist, modelsPathFor } from './src/net-allowlist.mjs';
import { MODELS_BASE } from './src/hosting.mjs';

const appUrl = new URL('./', self.location.href).href;
const appPath = new URL(appUrl).pathname;
const modelsPath = modelsPathFor(appUrl, MODELS_BASE); // 'models/' under the app, or a sibling site on the same origin (src/hosting.mjs)
const list = makeAllowlist({ origin: self.location.origin, appPath, modelsPath });
export const MODEL_CACHE = 'uwe-models-v1';
export const BUILD = '7cdc9fffb328cdb5'; // stamped by scripts/build.mjs
export const SHELL_PREFIX = 'uwe-shell-';
export const SHELL_CACHE = SHELL_PREFIX + 'v' + BUILD;
const NOT_SHELL = [appPath + 'vendor/', modelsPath];
const CACHED_PREFIXES = [appPath + 'vendor/', modelsPath];

async function tell(msg) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const c of clients) c.postMessage(msg);
}

// Stores the shell listed in build-manifest.json. A failure (no manifest, network error) leaves the worker working without an offline shell.
export async function precacheShell() {
  const res = await fetch(new Request(appUrl + 'build-manifest.json', { cache: 'no-store' }));
  if (!res.ok) return false;
  const manifest = await res.json();
  const files = Object.keys(manifest.files || {}).filter((f) => !f.startsWith('vendor/') && f !== 'build-manifest.json');
  if (!files.length) return false;
  const cache = await self.caches.open(SHELL_CACHE);
  try {
    for (const f of files) {
      const r = await fetch(new Request(appUrl + f, { cache: 'reload' }));
      if (!r.ok) throw new Error('shell file ' + f + ' answered ' + r.status);
      await cache.put(appUrl + f, r.clone());
      if (f === 'index.html') await cache.put(appUrl, r);
    }
  } catch (e) { await self.caches.delete(SHELL_CACHE); throw e; } // all or nothing
  return true;
}
export async function dropOldShells() {
  for (const n of await self.caches.keys()) if (n.startsWith(SHELL_PREFIX) && n !== SHELL_CACHE) await self.caches.delete(n);
}
self.addEventListener('install', (event) => { event.waitUntil(precacheShell().catch(() => false).then(() => self.skipWaiting())); });
self.addEventListener('activate', (event) => event.waitUntil(dropOldShells().catch(() => {}).then(() => self.clients.claim())));
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const r = list.check(req.url);
  if (r.ok) {
    if (req.method === 'GET' && !(req.headers && req.headers.has('range'))) {
      const path = new URL(req.url).pathname;
      if (CACHED_PREFIXES.some((p) => path.startsWith(p))) event.respondWith(self.caches.match(req.url, { cacheName: MODEL_CACHE }).then((hit) => hit || fetch(req)));
      else if (!NOT_SHELL.some((p) => path.startsWith(p))) event.respondWith(self.caches.match(req.url, { cacheName: SHELL_CACHE }).then((hit) => hit || fetch(req)));
    }
    return;
  }
  event.waitUntil(tell({ type: 'uwe-blocked', api: 'service-worker', url: req.url, destination: req.destination, reason: r.reason }));
  event.respondWith(Response.error());
});
