'use strict';
// Shared harness: start the 127.0.0.1 server and a fresh headless browser profile, sample process memory, and give helpers to drive web/page.mjs.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { start } = require('./server.cjs');
const { openEdge } = require('./browser.cjs');
const { startSampler } = require('./mem.cjs');
const EXES = { edge: undefined, chrome: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' };
const LOGS = path.join(__dirname, '..', 'logs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const b64ToF32 = (s) => { const b = Buffer.from(s, 'base64'); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice(); };

async function session(opts) {
  opts = opts || {};
  const srv = await start({ range: opts.range !== false });
  if (srv.address !== '127.0.0.1') throw new Error('server bound to ' + srv.address);
  const b = await openEdge({ exe: EXES[opts.browser || process.env.UWE_BROWSER || 'edge'], args: opts.args || [] });
  const sampler = startSampler(b.dir, 250);
  const pagePath = opts.page || '/app/index.html?csp=page';
  await b.goto(srv.origin + pagePath);
  for (let i = 0; i < 100; i++) { if (await b.evaluate('!!(window.uwe && window.uwe.ready)')) break; await sleep(100); }
  const S = {
    srv, b, sampler, origin: srv.origin,
    ev: (code, ms) => b.evaluate(code, ms),
    json: async (code, ms) => JSON.parse(await b.evaluate('(async()=>JSON.stringify(await (' + code + ')))()', ms)),
    call: (key, task, args, ms) => S.json(`window.uwe.call(${JSON.stringify(key)}, ${JSON.stringify(task)}, ${JSON.stringify(args || {})})`, ms),
    startWorker: (key, name, qs) => S.ev(`window.uwe.startWorker(${JSON.stringify(key)}, ${JSON.stringify(name)}, ${JSON.stringify(qs || '')}).then(()=>true)`),
    drain: () => S.json('window.uwe.drain()'),
    serverLog: async () => JSON.parse(await (await fetch(srv.origin + '/__requests')).text()),
    mem: (from, to) => sampler.summarize(from, to),
    baseline: () => sampler.summarize(Date.now() - 1500, Date.now()),
    close: async () => { sampler.stop(); try { await b.close(); } catch (e) { /* ignore */ } await srv.close(); },
  };
  S.browserVersion = b.version;
  return S;
}
// Compare what reached the server (ground truth) with what the service worker saw (design 14 layer 1) and what the lockdown wrappers saw (layer 3). Also check the net-allowlist.
const ALLOW = ['/app/', '/vendor/', '/models/', '/data/'];
function audit(serverEntries, drained) {
  const norm = (u) => { try { return new URL(u, 'http://x').pathname; } catch (e) { return String(u); } };
  const server = [...new Set(serverEntries.filter((e) => e.status < 400 || e.status === 404).map((e) => e.path))].filter((p) => !p.startsWith('/__'));
  const sw = new Set(drained.swLog.map((e) => e.path)); const swWorker = new Set(drained.swLog.filter((e) => !e.fromPage).map((e) => e.path));
  const lock = new Set(drained.lockLog.map((e) => norm(e.url)));
  const interesting = server.filter((p) => p.startsWith('/models/') || p.startsWith('/vendor/') || p.startsWith('/data/'));
  const cat = (p) => (p.endsWith('.wasm') && p.startsWith('/models/libs/') ? 'webllm-lib-wasm' : p.endsWith('.wasm') ? 'ort-wasm' : /\.mjs$/.test(p) && p.startsWith('/vendor/') ? 'library-module' : p.startsWith('/models/') && /params_shard|\.onnx$/.test(p) ? 'model-weights' : p.startsWith('/models/') ? 'model-config-or-tokenizer' : 'other');
  const byCat = {};
  for (const p of interesting) { const c = cat(p); const o = byCat[c] || (byCat[c] = { n: 0, seenBySW: 0, seenBySWFromWorker: 0, seenByLockdown: 0, notSeenByLockdown: [] }); o.n++; if (sw.has(p)) o.seenBySW++; if (swWorker.has(p)) o.seenBySWFromWorker++; if (lock.has(p)) o.seenByLockdown++; else o.notSeenByLockdown.push(p); }
  return { serverPaths: server.length, interestingPaths: interesting.length, notSeenBySW: interesting.filter((p) => !sw.has(p)), outsideAllowlist: server.filter((p) => !ALLOW.some((a) => p.startsWith(a))), swBlocked: drained.blocked.length, lockBlocked: drained.lockLog.filter((x) => !x.ok).length, byCategory: byCat };
}
function writeLog(name, obj) { fs.mkdirSync(LOGS, { recursive: true }); fs.writeFileSync(path.join(LOGS, name), JSON.stringify(obj, null, 1)); }
module.exports = { audit, session, sleep, sha256File, b64ToF32, writeLog, LOGS };


