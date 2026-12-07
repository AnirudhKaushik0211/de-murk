'use strict';
const { openEdge } = require('./lib/browser.cjs');
const { startSampler } = require('./lib/mem.cjs');
(async () => {
  const b = await openEdge({});
  console.log('dir', b.dir);
  const s = startSampler(b.dir, 300);
  await new Promise((r) => setTimeout(r, 12000));
  console.log('samples', s.samples.length, JSON.stringify(s.samples[s.samples.length - 1] || null).slice(0, 600));
  console.log(s.samples.map((x,i)=>i?x.t-s.samples[i-1].t:0).join(','));
  s.stop(); await b.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });


