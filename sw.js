// Service worker (design 6.7 and 14 layer 1): network gate, and (M8) offline use of downloaded models.
// Every request outside the same-origin allowlist is answered with Response.error() and reported to all clients as {type:'uwe-blocked'}.
// Allowed requests are not touched (the original Request goes to the network, so Range headers pass through).
// M8: a GET for a file under vendor/ or models/ that the model manager stored in Cache Storage uwe-models-v1 is answered from that cache, so the
// downloaded models (and the runtime they need) work without the network. Nothing else is cached, and the worker never writes to any cache.
// Offline caching of the app shell arrives with M10. Registered as a module worker so it can share src/net-allowlist.mjs with the lockdown.
import { makeAllowlist } from './src/net-allowlist.mjs';

const appPath = new URL('./', self.location.href).pathname;
const list = makeAllowlist({ origin: self.location.origin, appPath });
export const MODEL_CACHE = 'uwe-models-v1';
const CACHED_PREFIXES = [appPath + 'vendor/', appPath + 'models/'];

async function tell(msg) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const c of clients) c.postMessage(msg);
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const r = list.check(req.url);
  if (r.ok) {
    if (req.method === 'GET' && !(req.headers && req.headers.has('range')) && CACHED_PREFIXES.some((p) => new URL(req.url).pathname.startsWith(p))) {
      event.respondWith(self.caches.match(req.url, { cacheName: MODEL_CACHE }).then((hit) => hit || fetch(req)));
    }
    return;
  }
  event.waitUntil(tell({ type: 'uwe-blocked', api: 'service-worker', url: req.url, destination: req.destination, reason: r.reason }));
  event.respondWith(Response.error());
});
