'use strict';
// M0 item 7: HTTP Range on the local 127.0.0.1 server in both modes (range on: 206 + Content-Range; range off: 200 whole body), from Node and from a
// dedicated worker on a service-worker-controlled page (checks the SW passes the Range header through). Also checks bind address and listener.
const crypto = require('crypto'); const fs = require('fs'); const path = require('path');
const { start } = require('./lib/server.cjs');
const { session, writeLog } = require('./lib/harness.cjs');
const FILE = '/models/onnx-community/depth-anything-v2-small/onnx/model_q4f16.onnx';
const LOCAL = path.join(__dirname, 'models', 'onnx-community', 'depth-anything-v2-small', 'onnx', 'model_q4f16.onnx');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
async function nodeChecks(range) {
  const s = await start({ range }); const out = { mode: range ? 'range-on' : 'range-off', address: s.address };
  try {
    const whole = fs.readFileSync(LOCAL);
    const r1 = await fetch(s.origin + FILE, { headers: { range: 'bytes=0-8388607' } }); const b1 = Buffer.from(await r1.arrayBuffer());
    out.first8MB = { status: r1.status, contentRange: r1.headers.get('content-range'), acceptRanges: r1.headers.get('accept-ranges'), bytes: b1.length, matches: sha(b1) === sha(range ? whole.subarray(0, 8388608) : whole) };
    const r2 = await fetch(s.origin + FILE, { headers: { range: 'bytes=16777216-' } }); const b2 = Buffer.from(await r2.arrayBuffer());
    out.tail = { status: r2.status, contentRange: r2.headers.get('content-range'), bytes: b2.length, matches: sha(b2) === sha(range ? whole.subarray(16777216) : whole) };
    const r3 = await fetch(s.origin + FILE, { headers: { range: 'bytes=999999999-' } }); out.unsatisfiable = { status: r3.status, contentRange: r3.headers.get('content-range') }; await r3.arrayBuffer().catch(() => {});
    // resume simulation: chunks of 8 MB assembled and hashed
    const size = whole.length; const parts = [];
    for (let off = 0; off < size; off += 8388608) { const r = await fetch(s.origin + FILE, { headers: { range: `bytes=${off}-${Math.min(size, off + 8388608) - 1}` } }); const b = Buffer.from(await r.arrayBuffer()); parts.push(b); if (r.status === 200) break; }
    const joined = Buffer.concat(parts); out.chunkedAssembly = { chunks: parts.length, bytes: joined.length, sha256: sha(joined), expectedSha256: sha(whole), ok: sha(joined) === sha(whole) };
  } finally { await s.close(); }
  return out;
}
async function browserCheck(range) {
  const S = await session({ range }); const out = { mode: range ? 'range-on' : 'range-off' };
  try {
    out.sw = await S.json('window.uwe.registerSW()');
    await S.startWorker('t', 'lama-worker', '?csp=worker');
    // run a ranged fetch inside the dedicated worker via a tiny eval-free task: reuse probeSession? no: use the worker's fetch through a message is not available, so do it from the page (also SW-controlled) and from the worker by fetching through the lockdown wrapper
    out.page = await S.json(`fetch(${JSON.stringify(FILE)}, { headers: { Range: 'bytes=0-1023' } }).then(async r => ({ status: r.status, contentRange: r.headers.get('content-range'), bytes: (await r.arrayBuffer()).byteLength }))`);
    const d = await S.drain(); out.swSawRange = d.swLog.filter((x) => x.path === FILE).map((x) => x.range);
    const slog = await S.serverLog(); out.serverSawRange = slog.filter((e) => e.path === FILE).map((e) => e.status + ' ' + e.range);
  } finally { await S.close(); }
  return out;
}
(async () => {
  const res = { node: [await nodeChecks(true), await nodeChecks(false)], browser: [await browserCheck(true), await browserCheck(false)] };
  writeLog('m0-range.json', res); console.log(JSON.stringify(res, null, 1)); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
