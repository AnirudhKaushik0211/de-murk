// Model manager (design 12, FR-30, AC-18). Downloads the opted-in model files from the same site, checks them, and stores them in Cache Storage under the
// name uwe-models-v1, under the exact URL the runtime will ask for, so the runtimes find them without any further request and without a network.
// Nothing is requested before install() is called with consent: true (the dialog sets it). The module touches no pixels and no photo.
// Resume: with HTTP Range support a file is fetched in chunks (manifest.chunkBytes, 8 MB) and each verified chunk is kept in Cache Storage (cache uwe-part-v1),
// so an interrupted download restarts at the first missing chunk. Without Range support a file that the manifest lists as parts (each at most 64 MB) is fetched
// part by part, and an interrupted part restarts from its beginning; a file without parts is fetched whole. Every chunk has a SHA-256 in the manifest; after the last
// chunk the whole file is hashed again before it is written. A failed check re-fetches only that chunk, once; a second failure is E_INTEGRITY.
import { UweError } from '../core/errors.mjs';
export const PART_CACHE = 'uwe-part-v1';
const sha256Hex = async (buf) => {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  let s = '';
  for (let i = 0; i < d.length; i++) s += d[i].toString(16).padStart(2, '0');
  return s;
};
export const mb = (bytes) => bytes / 1e6;
export const mbText = (bytes) => `${mb(bytes).toFixed(1)} MB`;
export function fileUrl(modelsUrl, file) { return new URL(file.path, modelsUrl).href; }
// Content type of a stored file, so the service worker can serve module scripts and WebAssembly from the cache (both are type-checked by the browser).
export function contentType(p) { return /\.m?js$/.test(p) ? 'text/javascript; charset=utf-8' : /\.wasm$/.test(p) ? 'application/wasm' : /\.json$/.test(p) ? 'application/json' : 'application/octet-stream'; }
// Sum of bytes of the given model ids (all their files).
export function totalBytes(manifest, ids) {
  let t = 0;
  for (const m of manifest.models) if (ids.includes(m.id)) for (const f of m.files) t += f.size;
  return t;
}
// opts: { manifest, modelsUrl (absolute URL of the models folder, ending in /), appUrl (absolute URL of the app folder, for files with base 'app'),
//         fetchFn, cacheStorage, estimate (async () => ({quota, usage})), now }
export function createManager(opts) {
  const manifest = opts.manifest;
  const modelsUrl = opts.modelsUrl.endsWith('/') ? opts.modelsUrl : opts.modelsUrl + '/';
  const doFetch = opts.fetchFn || ((...a) => globalThis.fetch(...a));
  const cs = () => opts.cacheStorage || globalThis.caches;
  const estimate = opts.estimate || (async () => (globalThis.navigator && navigator.storage && navigator.storage.estimate ? navigator.storage.estimate() : { quota: Infinity, usage: 0 }));
  const now = opts.now || (() => Date.now());
  const byId = new Map(manifest.models.map((m) => [m.id, m]));
  const appUrl = opts.appUrl || new URL('../', modelsUrl).href;
  const baseOf = new Map();
  for (const m of manifest.models) for (const f of m.files) baseOf.set(f, m.base === 'app' ? appUrl : modelsUrl);
  const urlOf = (file) => new URL(file.path, baseOf.get(file) || modelsUrl).href;
  // M9: a WebLLM file is stored straight into the Cache Storage name WebLLM reads (file.cache, one of manifest.cacheNames), under the URL WebLLM asks for, so the
  // library finds it and never downloads it again (it fetches with Cache.add only on a miss). Every other file goes to manifest.cacheName.
  const cacheOf = (file) => file.cache || manifest.cacheName;
  // the selected ids plus what they need (the runtime), in manifest order
  const expand = (ids) => { const want = new Set(ids); for (const id of ids) for (const n of (byId.get(id) && byId.get(id).needs) || []) want.add(n); return manifest.models.filter((m) => want.has(m.id)).map((m) => m.id); };
  const chunkBytes = manifest.chunkBytes;
  const state = { rangeSupported: null };
  const partKey = (file, i) => `${new URL('uwe-part/', modelsUrl).href}${encodeURIComponent(file.path)}/${i}`;
  async function fileInstalled(file) {
    if (!(await cs().has(cacheOf(file)))) return false; // never create the cache just by looking
    const cache = await cs().open(cacheOf(file));
    const hit = await cache.match(urlOf(file));
    if (!hit) return false;
    return hit.headers.get('x-uwe-sha256') === file.sha256 && Number(hit.headers.get('content-length')) === file.size;
  }
  async function status(id) {
    const m = byId.get(id);
    if (!m) throw new UweError('E_MODEL', `Unknown model ${id}`);
    let have = 0;
    for (const f of m.files) if (await fileInstalled(f)) have++;
    if (have === m.files.length) { for (const n of m.needs || []) if ((await status(n)) !== 'installed') return 'partial'; return 'installed'; }
    return have > 0 ? 'partial' : 'absent';
  }
  async function installedIds() {
    const out = [];
    for (const m of manifest.models) if ((await status(m.id)) === 'installed') out.push(m.id);
    return out;
  }
  // Bytes still to fetch for the selected ids, counting verified chunks that are already stored as done.
  async function remainingBytes(ids) {
    let t = 0;
    for (const m of manifest.models) {
      if (!ids.includes(m.id)) continue;
      for (const f of m.files) {
        if (await fileInstalled(f)) continue;
        t += f.size;
      }
    }
    return t;
  }
  // What a download of these ids would fetch now: one row per model (the runtime included when needed), with what is already installed.
  async function planFor(ids) {
    const rows = [];
    let need = 0;
    for (const id of expand(ids)) {
      const m = byId.get(id);
      let bytes = 0, missing = 0;
      for (const f of m.files) { bytes += f.size; if (!(await fileInstalled(f))) missing += f.size; }
      need += missing;
      rows.push({ id, name: m.name, licence: m.licence, enables: m.enables, time: m.time, memory: m.memory, bytes, missingBytes: missing, installed: missing === 0 });
    }
    return { rows, downloadBytes: need };
  }
  function plan(ids) {
    const chosen = manifest.models.filter((m) => ids.includes(m.id));
    return { models: chosen.map((m) => ({ id: m.id, name: m.name, bytes: m.files.reduce((s, f) => s + f.size, 0), licence: m.licence, enables: m.enables })), totalBytes: totalBytes(manifest, ids) };
  }
  async function checkQuota(needBytes) {
    const e = await estimate();
    if (e && Number.isFinite(e.quota)) {
      const free = e.quota - (e.usage || 0);
      if (free < needBytes * 1.5) throw new UweError('E_QUOTA', `There is not enough free browser storage for this download (about ${mbText(needBytes * 1.5)} needed, ${mbText(Math.max(0, free))} free). Nothing was downloaded.`, true);
    }
  }
  async function fetchRange(url, start, end, signal) {
    let res;
    try { res = await doFetch(url, { headers: { Range: `bytes=${start}-${end}` }, signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch (e) {
      if (signal && signal.aborted) throw new UweError('E_CANCELLED', 'The download was cancelled.', true);
      throw new UweError('E_NETWORK', 'The download was interrupted. Choose Download again to continue where it stopped.', true);
    }
    return res;
  }
  async function fetchWhole(url, signal) {
    let res;
    try { res = await doFetch(url, { signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch (e) {
      if (signal && signal.aborted) throw new UweError('E_CANCELLED', 'The download was cancelled.', true);
      throw new UweError('E_NETWORK', 'The download was interrupted. Choose Download again to continue where it stopped.', true);
    }
    if (!res.ok) throw new UweError('E_NETWORK', `The server answered ${res.status} for a model file.`, true);
    return res;
  }
  async function readBody(res, signal, onBytes) {
    // stream so progress moves; falls back to arrayBuffer when the body is not a stream
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader();
      const parts = [];
      let n = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          parts.push(value); n += value.length; onBytes(value.length);
        }
      } catch (e) {
        if (signal && signal.aborted) throw new UweError('E_CANCELLED', 'The download was cancelled.', true);
        throw new UweError('E_NETWORK', 'The download was interrupted. Choose Download again to continue where it stopped.', true);
      }
      const out = new Uint8Array(n);
      let o = 0;
      for (const p of parts) { out.set(p, o); o += p.length; }
      return out;
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    onBytes(buf.length);
    return buf;
  }
  async function putPart(file, i, bytes) {
    const c = await cs().open(PART_CACHE);
    await c.put(partKey(file, i), new Response(bytes, { headers: { 'content-length': String(bytes.length) } }));
  }
  async function getPart(file, i) {
    const c = await cs().open(PART_CACHE);
    const r = await c.match(partKey(file, i));
    return r ? new Uint8Array(await r.arrayBuffer()) : null;
  }
  async function dropParts(file, count) {
    const c = await cs().open(PART_CACHE);
    for (let i = 0; i < count; i++) await c.delete(partKey(file, i));
  }
  // Segments of one file. A file that the manifest lists as parts (each at most maxPartBytes, hosted as separate files) is fetched part by part, each part whole.
  // Any other file is fetched in chunks of manifest.chunkBytes with Range requests, or whole when the server has no Range support.
  function segmentsOf(file) {
    if (file.parts) return file.parts.map((p, i) => ({ i, url: new URL(p.path, baseOf.get(file) || modelsUrl).href, start: 0, size: p.size, sha256: p.sha256, whole: true }));
    const out = [];
    const n = Math.ceil(file.size / chunkBytes);
    for (let i = 0; i < n; i++) out.push({ i, url: urlOf(file), start: i * chunkBytes, size: Math.min(chunkBytes, file.size - i * chunkBytes), sha256: file.chunks ? file.chunks[i] : null, whole: false });
    return out;
  }
  async function fetchSegment(seg, ctx, wholeFile) {
    const { signal, onBytes } = ctx;
    const verify = async (bytes) => bytes.length === seg.size && (!seg.sha256 || (await sha256Hex(bytes)) === seg.sha256);
    for (let attempt = 0; attempt < 2; attempt++) {
      let bytes;
      if (seg.whole || state.rangeSupported === false) {
        const res = await fetchWhole(seg.url, signal);
        bytes = await readBody(res, signal, onBytes);
        if (!seg.whole) bytes = bytes.subarray(seg.start, seg.start + seg.size); // the server sent the whole file: take this chunk's part
      } else {
        const res = await fetchRange(seg.url, seg.start, seg.start + seg.size - 1, signal);
        if (res.status === 206) {
          state.rangeSupported = true;
          bytes = await readBody(res, signal, onBytes);
        } else if (res.status === 200) {
          // the server ignored Range: from now on whole files, and this answer already holds the whole file
          state.rangeSupported = false;
          const all = await readBody(res, signal, onBytes);
          if (all.length === wholeFile.size) { ctx.wholeBytes = all; bytes = all.subarray(seg.start, seg.start + seg.size); } else bytes = all;
        } else throw new UweError('E_NETWORK', `The server answered ${res.status} for a model file.`, true);
      }
      if (await verify(bytes)) return bytes.slice();
      if (attempt === 1) throw new UweError('E_INTEGRITY', 'A downloaded file failed its check twice. Nothing was installed. Choose Download to try again.', false);
    }
    return null;
  }
  async function installFile(file, ctx) {
    if (await fileInstalled(file)) return;
    const segs = segmentsOf(file);
    const have = new Map();
    // resume: keep stored segments whose length and hash still match
    for (const s of segs) {
      const stored = await getPart(file, s.i);
      if (stored && stored.length === s.size && (!s.sha256 || (await sha256Hex(stored)) === s.sha256)) { have.set(s.i, stored); ctx.resumed++; ctx.onBytes(s.size); }
    }
    ctx.wholeBytes = null;
    for (const s of segs) {
      if (have.has(s.i)) continue;
      if (ctx.signal && ctx.signal.aborted) throw new UweError('E_CANCELLED', 'The download was cancelled.', true);
      const bytes = await fetchSegment(s, ctx, file);
      have.set(s.i, bytes);
      await putPart(file, s.i, bytes);
      if (ctx.wholeBytes) { // the whole file arrived in one answer: fill every chunk from it
        for (const t of segs) if (!have.has(t.i)) have.set(t.i, ctx.wholeBytes.slice(t.start, t.start + t.size));
        ctx.wholeBytes = null;
      }
    }
    const blob = new Blob(segs.map((s) => have.get(s.i)));
    if (blob.size !== file.size) throw new UweError('E_INTEGRITY', 'A downloaded file has the wrong size. Nothing was installed.', false);
    const buf = await blob.arrayBuffer();
    if ((await sha256Hex(buf)) !== file.sha256) {
      await dropParts(file, segs.length);
      throw new UweError('E_INTEGRITY', 'A downloaded file failed its final check. Nothing was installed. Choose Download to try again.', false);
    }
    const cache = await cs().open(cacheOf(file));
    await cache.put(urlOf(file), new Response(buf, { status: 200, headers: { 'content-type': contentType(file.path), 'content-length': String(file.size), 'x-uwe-sha256': file.sha256 } }));
    await dropParts(file, segs.length);
    ctx.onFileDone(file);
  }  // ids: model ids. opts: { consent: true (required), signal, onProgress({doneBytes, totalBytes, percent, rateBps, etaSeconds, file, resumedChunks}) }
  async function install(ids, o = {}) {
    if (o.consent !== true) throw new UweError('E_CONSENT', 'Nothing is downloaded without your consent.', true);
    const all = expand(ids);
    const chosen = manifest.models.filter((m) => all.includes(m.id));
    if (!chosen.length) return { installed: [], resumedChunks: 0 };
    const need = await remainingBytes(all);
    await checkQuota(need);
    const total = chosen.reduce((s, m) => s + m.files.reduce((a, f) => a + f.size, 0), 0);
    const ctx = { signal: o.signal, resumed: 0, wholeBytes: null, samples: [] };
    let doneBytes = 0, lastEmit = 0, currentFile = '';
    const emit = (force) => {
      const t = now();
      if (!force && t - lastEmit < 200) return;
      lastEmit = t;
      ctx.samples.push([t, doneBytes]);
      while (ctx.samples.length > 2 && t - ctx.samples[0][0] > 5000) ctx.samples.shift();
      const a = ctx.samples[0], b = ctx.samples[ctx.samples.length - 1];
      const rate = b[0] > a[0] ? ((b[1] - a[1]) / (b[0] - a[0])) * 1000 : 0;
      if (o.onProgress) o.onProgress({ doneBytes, totalBytes: total, percent: total ? (doneBytes / total) * 100 : 100, rateBps: rate, etaSeconds: rate > 0 ? (total - doneBytes) / rate : null, file: currentFile, resumedChunks: ctx.resumed });
    };
    ctx.onBytes = (n) => { doneBytes += n; emit(false); };
    ctx.onFileDone = () => { emit(true); };
    // bytes of files that were already installed count as done
    for (const m of chosen) for (const f of m.files) if (await fileInstalled(f)) doneBytes += f.size;
    emit(true);
    for (const m of chosen) {
      for (const f of m.files) {
        currentFile = f.path;
        await installFile(f, ctx);
      }
    }
    emit(true);
    return { installed: chosen.map((m) => m.id), resumedChunks: ctx.resumed, rangeSupported: state.rangeSupported };
  }
  // Removes what this app stored: every cache whose name starts with uwe-, and, inside the Cache Storage names recorded for WebLLM, only entries under our models path.
  async function remove() {
    const storage = cs();
    const names = await storage.keys();
    const removed = { caches: [], entries: 0 };
    // the offline app shell (uwe-shell-) is not a downloaded model and stays
    for (const n of names) if (n.startsWith('uwe-') && !n.startsWith('uwe-shell-')) { await storage.delete(n); removed.caches.push(n); }
    const base = new URL(modelsUrl).pathname;
    for (const n of manifest.cacheNames || []) {
      if (!(await storage.has(n))) continue;
      const c = await storage.open(n);
      for (const req of await c.keys()) {
        let p;
        try { p = new URL(req.url).pathname; } catch (e) { continue; }
        if (p.startsWith(base)) { await c.delete(req); removed.entries++; }
      }
    }
    return removed;
  }
  return { status, installedIds, plan, planFor, expand, install, remove, remainingBytes, fileInstalled, get rangeSupported() { return state.rangeSupported; }, modelsUrl, model: (id) => byId.get(id) };
}
