// Service worker (design 6.7 and 14 layer 1): network gate only in this milestone.
// Every request outside the same-origin allowlist is answered with Response.error() and reported to all clients as {type:'uwe-blocked'}.
// Allowed requests are not touched (the original Request goes to the network, so Range headers pass through).
// Offline caching of the app shell arrives with M10. Registered as a module worker so it can share src/net-allowlist.mjs with the lockdown.
import { makeAllowlist } from './src/net-allowlist.mjs';

const list = makeAllowlist({ origin: self.location.origin, appPath: new URL('./', self.location.href).pathname });

async function tell(msg) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const c of clients) c.postMessage(msg);
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const r = list.check(req.url);
  if (r.ok) return;
  event.waitUntil(tell({ type: 'uwe-blocked', api: 'service-worker', url: req.url, destination: req.destination, reason: r.reason }));
  event.respondWith(Response.error());
});
