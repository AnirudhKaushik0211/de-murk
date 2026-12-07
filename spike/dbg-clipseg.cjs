'use strict';
// Debug helper (kept as evidence): load CLIPSeg with verbose ORT logging and print the log lines around the failure.
const { session, writeLog } = require('./lib/harness.cjs');
(async () => {
  const [dtype, device] = [process.argv[2] || 'q4f16', process.argv[3] || 'webgpu'];
  const S = await session({});
  try {
    await S.json('window.uwe.registerSW()');
    await S.startWorker('tf', 'tf-worker', '?csp=worker');
    const r = await S.call('tf', 'clipsegLoad', { dtype, device, logLevel: 'verbose' });
    const lines = (await S.call('tf', 'consoleLines')).result.lines;
    const out = { dtype, device, load: r, lines: lines.slice(-60), browserErrors: S.b.errors.slice(0, 10) };
    writeLog('dbg-clipseg-' + dtype + '-' + device + '.json', out);
    console.log(JSON.stringify(r).slice(0, 400)); console.log(lines.slice(-40).join('\n'));
  } finally { await S.close(); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
