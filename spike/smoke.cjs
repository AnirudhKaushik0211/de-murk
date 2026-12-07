'use strict';
// Quick harness smoke test: page loads under the design CSP, service worker controls it, a Transformers.js worker (lockdown first) starts and reports GPU info.
const { session, writeLog } = require('./lib/harness.cjs');
(async () => {
  const S = await session({});
  try {
    console.log('browser', S.browserVersion, 'origin', S.origin);
    const to=(p,ms,l)=>Promise.race([p,new Promise((_,r)=>setTimeout(()=>r(new Error('timeout '+l)),ms))]); console.log('page errors',S.b.errors); console.log('sw', await to(S.json('window.uwe.registerSW()'),20000,'sw').catch(e=>e.message));
    console.log('worker', await S.startWorker('tf', 'tf-worker', '?csp=worker').catch((e) => 'ERR ' + e.message));
    console.log('info', JSON.stringify(await S.call('tf', 'info')));
    console.log('drain', JSON.stringify(await S.drain()).slice(0, 1500));
    console.log('errors', S.b.errors.slice(0, 10));
  } finally { await S.close(); }
})().catch((e) => { console.error(e); process.exit(1); });

