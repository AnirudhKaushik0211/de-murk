// Single definition of which URLs the app may touch (design 6.7 and 14). Shared by sw.js (layer 1) and workers/lockdown.mjs (layer 3).
// Rule: http(s) only, no userinfo, same origin as the app, and a path under the app path or the models path.
// Everything is decided on the URL as the platform parses it, so backslash, percent-encoded dot segments and protocol-relative forms
// are judged by where they actually resolve to.

function normPrefix(p) {
  let s = String(p);
  if (!s.startsWith('/')) s = '/' + s;
  if (!s.endsWith('/')) s += '/';
  return s;
}

export function makeAllowlist({ origin, appPath = '/', modelsPath = null }) {
  const prefixes = [appPath, modelsPath].filter(Boolean).map(normPrefix);
  function check(raw, base) {
    let text;
    if (typeof raw === 'string') text = raw;
    else if (raw && typeof raw.url === 'string') text = raw.url; // Request
    else if (raw && typeof raw.href === 'string') text = raw.href; // URL
    else text = String(raw);
    let u;
    try { u = new URL(text, base || origin + '/'); } catch (e) { return { ok: false, reason: 'unparseable', url: text }; }
    const url = u.href;
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, reason: 'scheme', url };
    if (u.username || u.password) return { ok: false, reason: 'userinfo', url };
    if (u.origin !== origin) return { ok: false, reason: 'origin', url };
    if (!prefixes.some((p) => u.pathname.startsWith(p))) return { ok: false, reason: 'path', url };
    return { ok: true, reason: null, url };
  }
  return { check, isAllowed: (raw, base) => check(raw, base).ok, prefixes };
}

// Path of the models folder: modelsBase (src/hosting.mjs) resolved against the app root URL.
export function modelsPathFor(appUrl, modelsBase) {
  return new URL(modelsBase, appUrl).pathname;
}
// Path of the app root for a script located at `relDepth` directories below it (e.g. src/workers/lockdown.mjs is 2 below the root).
export function appPathFromModuleUrl(moduleUrl, relUp) {
  return new URL(relUp, moduleUrl).pathname;
}
