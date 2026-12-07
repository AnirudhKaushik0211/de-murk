// M0 spike service worker: design 14 layer 1 (network gate) plus a request log. Not product code.
// Allowlist: same origin and path under /app/, /vendor/ or /models/. Anything else gets Response.error() and a 'uwe-blocked' message to all clients.
const PREFIXES = ['/app/', '/vendor/', '/models/', '/data/']; // /data/ = spike test images only (product images come from file inputs)
let pageClientId = null;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
async function tell(msg) { const cs = await self.clients.matchAll({ includeUncontrolled: true }); for (const c of cs) c.postMessage(msg); }
self.addEventListener('fetch', (event) => {
  const req = event.request; const url = new URL(req.url);
  if (event.resultingClientId && req.mode === 'navigate') pageClientId = event.resultingClientId;
  const allowed = url.origin === self.location.origin && PREFIXES.some((p) => url.pathname.startsWith(p));
  const entry = { type: 'sw-seen', url: req.url, path: url.pathname, dest: req.destination, mode: req.mode, method: req.method, range: req.headers.get('range'), clientId: event.clientId || null, fromPage: !!(event.clientId && event.clientId === pageClientId), allowed };
  event.waitUntil(tell(entry));
  if (!allowed) { event.waitUntil(tell({ type: 'uwe-blocked', url: req.url, destination: req.destination })); event.respondWith(Response.error()); return; }
  // pass through unchanged (Range headers are forwarded because the original Request is used)
});

