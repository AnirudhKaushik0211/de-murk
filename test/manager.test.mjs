// Model manager (M8; AC-18, FR-30): consent, exact sizes, Range chunks and resume, no-Range part resume, integrity, quota, removal rule.
// Runs against the real loopback server (scripts/serve.mjs) with small fixture files and an in-memory Cache Storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer } from '../scripts/serve.mjs';
import { createManager, totalBytes, mbText, PART_CACHE } from '../src/models/manager.mjs';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const CHUNK = 8000;
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uwe-models-'));
  const rnd = (n, seed) => { const b = Buffer.alloc(n); let x = seed; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; b[i] = x >> 16; } return b; };
  const files = { 'org/m/one.bin': rnd(30000, 1), 'org/m/two.json': rnd(900, 2), 'org/m/big.bin': rnd(40000, 3) };
  for (const [p, b] of Object.entries(files)) {
    if (p === 'org/m/big.bin') { // hosted as two parts only (no whole file on the server)
      fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
      fs.writeFileSync(path.join(dir, p + '.part0'), b.subarray(0, 20000));
      fs.writeFileSync(path.join(dir, p + '.part1'), b.subarray(20000));
      continue;
    }
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), b);
  }
  const chunks = (b) => { const o = []; for (let i = 0; i < b.length; i += CHUNK) o.push(sha(b.subarray(i, i + CHUNK))); return o; };
  const entry = (p) => ({ path: p, size: files[p].length, sha256: sha(files[p]), chunks: chunks(files[p]) });
  const big = entry('org/m/big.bin');
  big.parts = [{ path: 'org/m/big.bin.part0', size: 20000, sha256: sha(files['org/m/big.bin'].subarray(0, 20000)) }, { path: 'org/m/big.bin.part1', size: 20000, sha256: sha(files['org/m/big.bin'].subarray(20000)) }];
  delete big.chunks;
  const manifest = {
    v: 1, modelsBase: 'models/', cacheName: 'uwe-models-v1', chunkBytes: CHUNK, cacheNames: ['webllm/model'],
    models: [
      { id: 'small', name: 'Small', licence: 'Apache-2.0', enables: 'x', files: [entry('org/m/one.bin'), entry('org/m/two.json')] },
      { id: 'parted', name: 'Parted', licence: 'Apache-2.0', enables: 'y', files: [big] },
    ],
  };
  return { dir, manifest, files };
}
// Minimal in-memory CacheStorage (keys are absolute URLs).
function fakeCaches() {
  const stores = new Map();
  const norm = (r) => new URL(typeof r === 'string' ? r : r.url, 'http://x/').href;
  const mk = (name) => {
    const m = new Map();
    stores.set(name, m);
    return {
      async put(req, res) { m.set(norm(req), { status: res.status, headers: [...res.headers.entries()], body: new Uint8Array(await res.arrayBuffer()) }); },
      async match(req) { const e = m.get(norm(req)); return e ? new Response(e.body, { status: e.status, headers: e.headers }) : undefined; },
      async delete(req) { return m.delete(norm(req)); },
      async keys() { return [...m.keys()].map((u) => new Request(u)); },
    };
  };
  const handles = new Map();
  return {
    stores,
    async open(name) { if (!handles.has(name)) handles.set(name, mk(name)); return handles.get(name); },
    async keys() { return [...stores.keys()]; },
    async has(name) { return stores.has(name); },
    async delete(name) { handles.delete(name); return stores.delete(name); },
  };
}
async function setup({ range = true } = {}) {
  const fx = fixture();
  const log = [];
  const srv = await createServer({ root: fx.dir, models: fx.dir, range, log });
  const cacheStorage = fakeCaches();
  let tick = 0; // a fake clock that moves 1 s per reading, so progress is reported on every call
  const mgr = (extra = {}) => createManager({ now: () => (tick += 1000), manifest: fx.manifest, modelsUrl: srv.origin + '/models/', cacheStorage, estimate: async () => ({ quota: 1e12, usage: 0 }), ...extra });
  return { fx, srv, log, cacheStorage, mgr };
}
const stored = async (cacheStorage, url) => { const c = await cacheStorage.open('uwe-models-v1'); const r = await c.match(url); return r ? Buffer.from(await r.arrayBuffer()) : null; };
test('exact sizes come from the manifest in decimal MB, and the real manifest has a size and hash for every file', async () => {
  const real = JSON.parse(fs.readFileSync(new URL('../src/models/manifest.json', import.meta.url), 'utf8'));
  for (const m of real.models) {
    for (const f of m.files) { assert.ok(f.size > 0 && /^[0-9a-f]{64}$/.test(f.sha256), f.path); assert.equal(f.chunks.length, Math.ceil(f.size / real.chunkBytes)); }
    assert.ok(m.licence && m.enables && m.source && m.revision, m.id);
  }
  assert.equal(real.cacheName, 'uwe-models-v1');
  // M10: depth and the language model were removed from the product manifest (docs/DECISIONS.md M10-01, M10-02); only matcher, regions and object removal are offered
  assert.deepEqual(real.models.filter((m) => !m.id.startsWith('runtime')).map((m) => m.id), ['matcher', 'regions', 'lama']);
  assert.ok(!real.models.some((m) => /depth|llm/.test(m.id)), 'no depth or language-model entry is offered');
  assert.equal(mbText(totalBytes(real, ['matcher'])), '23.7 MB');
  assert.equal(mbText(totalBytes(real, ['matcher', 'regions'])), '165.4 MB');
  assert.equal(mbText(totalBytes(real, ['regions'])), '141.8 MB');
  assert.equal(mbText(totalBytes(real, ['lama'])), '208.0 MB');
});
test('no request is made before install() is called with consent; without consent nothing is fetched', async () => {
  const t = await setup();
  try {
    const m = t.mgr();
    assert.deepEqual(await m.installedIds(), []);
    assert.equal(m.plan(['small']).totalBytes, 30900);
    await assert.rejects(m.install(['small']), (e) => e.code === 'E_CONSENT');
    await assert.rejects(m.install(['small'], { consent: 'yes' }), (e) => e.code === 'E_CONSENT');
    assert.equal(t.log.length, 0, 'the server saw no request');
  } finally { await t.srv.close(); }
});
test('with Range support: chunks of 8000 bytes, every chunk verified, file written under the exact URL with its hash, parts removed', async () => {
  const t = await setup();
  try {
    const m = t.mgr();
    const seen = [];
    const r = await m.install(['small'], { consent: true, onProgress: (p) => seen.push(p) });
    assert.deepEqual(r.installed, ['small']);
    assert.equal(r.rangeSupported, true);
    const url = t.srv.origin + '/models/org/m/one.bin';
    assert.ok((await stored(t.cacheStorage, url)).equals(t.fx.files['org/m/one.bin']));
    assert.equal(await m.status('small'), 'installed');
    assert.deepEqual(await m.installedIds(), ['small']);
    const ranged = t.log.filter((e) => e.range);
    assert.equal(ranged.length, 4 + 1, 'four chunks of the 30000-byte file and one for the small file');
    assert.ok(ranged.every((e) => e.status === 206));
    assert.equal(seen[seen.length - 1].percent, 100);
    assert.equal((await t.cacheStorage.open(PART_CACHE)) && [...(t.cacheStorage.stores.get(PART_CACHE) || new Map()).keys()].length, 0, 'part entries are deleted after assembly');
    // a second call downloads nothing
    t.log.length = 0;
    await m.install(['small'], { consent: true });
    assert.equal(t.log.length, 0);
  } finally { await t.srv.close(); }
});
test('cancel keeps the verified chunks; the next install resumes at the first missing chunk and does not fetch the verified ones again', async () => {
  const t = await setup();
  try {
    const m = t.mgr();
    const ac = new AbortController();
    let aborted = false;
    await assert.rejects(m.install(['small'], { consent: true, signal: ac.signal, onProgress: (p) => { if (!aborted && p.doneBytes >= 17000) { aborted = true; ac.abort(); } } }), (e) => e.code === 'E_CANCELLED');
    const partKeys = [...(t.cacheStorage.stores.get(PART_CACHE) || new Map()).keys()];
    assert.ok(partKeys.length >= 2, `kept ${partKeys.length} chunks`);
    assert.equal(await m.status('small'), 'absent');
    t.log.length = 0;
    const m2 = t.mgr(); // a new page load: new manager, same Cache Storage
    const r = await m2.install(['small'], { consent: true });
    assert.ok(r.resumedChunks >= 2);
    const ranges = t.log.filter((e) => e.range).map((e) => e.range);
    const fetchedFirstChunk = ranges.includes('bytes=0-7999');
    assert.equal(fetchedFirstChunk, false, 'chunk 0 was verified before and is not fetched again');
    assert.equal(await m2.status('small'), 'installed');
  } finally { await t.srv.close(); }
});
test('a corrupted chunk is detected by its SHA-256 and that chunk alone is fetched again; a chunk that stays bad is E_INTEGRITY', async () => {
  const t = await setup();
  try {
    let flipped = 0;
    const flaky = (times) => async (url, init) => {
      const res = await fetch(url, init);
      if (init && init.headers && init.headers.Range === 'bytes=8000-15999' && flipped < times) {
        flipped++;
        const b = new Uint8Array(await res.arrayBuffer()); b[5] ^= 0xff;
        return new Response(b, { status: 206, headers: res.headers });
      }
      return res;
    };
    const m = t.mgr({ fetchFn: flaky(1) });
    await m.install(['small'], { consent: true });
    assert.equal(flipped, 1);
    const refetched = t.log.filter((e) => e.range === 'bytes=8000-15999').length;
    assert.equal(refetched, 2, 'the bad chunk was fetched twice, the others once');
    assert.equal(t.log.filter((e) => e.range === 'bytes=0-7999').length, 1);
    assert.ok((await stored(t.cacheStorage, t.srv.origin + '/models/org/m/one.bin')).equals(t.fx.files['org/m/one.bin']));
    // stays bad
    const t2 = await setup();
    flipped = 0;
    const m2 = createManager({ manifest: t2.fx.manifest, modelsUrl: t2.srv.origin + '/models/', cacheStorage: t2.cacheStorage, estimate: async () => ({ quota: 1e12, usage: 0 }), fetchFn: flaky(5) });
    await assert.rejects(m2.install(['small'], { consent: true }), (e) => e.code === 'E_INTEGRITY' && e.recoverable === false);
    assert.equal(await m2.status('small'), 'absent');
    await t2.srv.close();
  } finally { await t.srv.close(); }
});
test('a file whose bytes are wrong but whose chunks pass is still refused by the whole-file hash', async () => {
  const t = await setup();
  try {
    const bad = JSON.parse(JSON.stringify(t.fx.manifest));
    bad.models[0].files[1].sha256 = '0'.repeat(64); // two.json: single chunk matches, final hash does not
    const m = createManager({ manifest: bad, modelsUrl: t.srv.origin + '/models/', cacheStorage: t.cacheStorage, estimate: async () => ({ quota: 1e12, usage: 0 }) });
    await assert.rejects(m.install(['small'], { consent: true }), (e) => e.code === 'E_INTEGRITY');
    assert.equal(await stored(t.cacheStorage, t.srv.origin + '/models/org/m/two.json'), null);
  } finally { await t.srv.close(); }
});
test('without Range support: a file with parts is fetched part by part and an interrupted download resumes at part granularity', async () => {
  const t = await setup({ range: false });
  try {
    // the connection drops when part 1 is requested
    const m = t.mgr({ fetchFn: async (url, init) => { if (String(url).endsWith('.part1')) throw new TypeError('network down'); return fetch(url, init); } });
    await assert.rejects(m.install(['parted'], { consent: true }), (e) => e.code === 'E_NETWORK' && e.recoverable === true);
    const kept = [...(t.cacheStorage.stores.get(PART_CACHE) || new Map()).keys()].length;
    assert.equal(kept, 1, 'part 0 is kept');
    t.log.length = 0;
    const m2 = t.mgr();
    const r = await m2.install(['parted'], { consent: true });
    assert.equal(r.resumedChunks, 1);
    assert.deepEqual(t.log.filter((e) => e.status === 200).map((e) => e.path), ['/models/org/m/big.bin.part1'], 'only the missing part is fetched, whole');
    assert.ok((await stored(t.cacheStorage, t.srv.origin + '/models/org/m/big.bin')).equals(t.fx.files['org/m/big.bin']));
  } finally { await t.srv.close(); }
});
test('without Range support a file without parts is fetched whole once (the server answers 200 to a Range request) and still verifies', async () => {
  const t = await setup({ range: false });
  try {
    const m = t.mgr();
    const r = await m.install(['small'], { consent: true });
    assert.equal(r.rangeSupported, false);
    assert.ok(t.log.every((e) => e.status === 200));
    assert.equal(t.log.filter((e) => e.path.endsWith('one.bin')).length, 1, 'the whole 30000-byte file came in one answer and filled all chunks');
    assert.equal(await m.status('small'), 'installed');
  } finally { await t.srv.close(); }
});
test('a download that would not fit is blocked before any request, with the numbers', async () => {
  const t = await setup();
  try {
    const m = t.mgr({ estimate: async () => ({ quota: 40000, usage: 0 }) });
    await assert.rejects(m.install(['small'], { consent: true }), (e) => e.code === 'E_QUOTA' && /free browser storage/.test(e.message));
    assert.equal(t.log.length, 0);
  } finally { await t.srv.close(); }
});
test('a model that needs the runtime installs it too, from the app path, with a content type the service worker can serve; the dialog plan counts only missing bytes', async () => {
  const t = await setup();
  try {
    const js = Buffer.from('export const x = 1;\n');
    fs.mkdirSync(path.join(t.fx.dir, 'vendor'), { recursive: true });
    fs.writeFileSync(path.join(t.fx.dir, 'vendor', 'rt.mjs'), js);
    const man = JSON.parse(JSON.stringify(t.fx.manifest));
    man.models.unshift({ id: 'rt', base: 'app', name: 'Runtime', licence: 'MIT', enables: 'r', files: [{ path: 'vendor/rt.mjs', size: js.length, sha256: sha(js), chunks: [sha(js)] }] });
    man.models.find((m) => m.id === 'small').needs = ['rt'];
    const m = createManager({ manifest: man, modelsUrl: t.srv.origin + '/models/', appUrl: t.srv.origin + '/', cacheStorage: t.cacheStorage, estimate: async () => ({ quota: 1e12, usage: 0 }) });
    const before = await m.planFor(['small']);
    assert.deepEqual(before.rows.map((r) => r.id), ['rt', 'small']);
    assert.equal(before.downloadBytes, 30900 + js.length);
    assert.equal(t.log.length, 0, 'planning makes no request');
    await m.install(['small'], { consent: true });
    const c = await t.cacheStorage.open('uwe-models-v1');
    const hit = await c.match(t.srv.origin + '/vendor/rt.mjs');
    assert.ok(hit);
    assert.match(hit.headers.get('content-type'), /javascript/);
    assert.equal(await m.status('small'), 'installed');
    assert.equal((await m.planFor(['small'])).downloadBytes, 0);
    await c.delete(t.srv.origin + '/vendor/rt.mjs');
    assert.equal(await m.status('small'), 'partial', 'a model without its runtime is not installed');
  } finally { await t.srv.close(); }
});
test('remove deletes the uwe- caches and only the entries under the models path in the recorded WebLLM caches; other caches stay', async () => {
  const t = await setup();
  try {
    const m = t.mgr();
    await m.install(['small'], { consent: true });
    const base = t.srv.origin;
    const web = await t.cacheStorage.open('webllm/model');
    await web.put(base + '/models/Qwen/params_shard_0.bin', new Response('a'));
    await web.put('http://other.example/models-x/shard', new Response('b'));
    await web.put(base + '/somewhere/else', new Response('c'));
    const other = await t.cacheStorage.open('other-project-cache');
    await other.put(base + '/models/org/m/one.bin', new Response('keep'));
    const r = await m.remove();
    assert.ok(r.caches.includes('uwe-models-v1'));
    assert.equal(r.entries, 1);
    assert.equal(await m.status('small'), 'absent');
    assert.ok(await t.cacheStorage.has('other-project-cache'));
    assert.equal((await other.keys()).length, 1);
    assert.equal((await web.keys()).length, 2);
  } finally { await t.srv.close(); }
});
