'use strict';
const { session } = require('./lib/harness.cjs');
const to = (p, ms, l) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('timeout ' + l)), ms))]);
(async () => {
  const S = await session({});
  try {
    S.ev("navigator.serviceWorker.register('/app/sw.js',{scope:'/app/'}).then(r=>{window.__reg='registered '+r.scope}, e=>{window.__reg='ERR '+e.name+': '+e.message})").catch(() => {});
    await new Promise((r) => setTimeout(r, 4000));
    console.log(await to(S.ev('window.__reg || "pending"'), 5000, 'reg'));
    console.log(await to(S.ev("(async()=>{const rs=await navigator.serviceWorker.getRegistrations();return JSON.stringify(rs.map(r=>({s:r.scope,i:r.installing&&r.installing.state,w:r.waiting&&r.waiting.state,a:r.active&&r.active.state})))+' ctrl='+!!navigator.serviceWorker.controller})()"), 5000, 'regs').catch((e) => e.message));
    console.log('attached', JSON.stringify(S.b.attached), 'errors', S.b.errors);
  } finally { await S.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
