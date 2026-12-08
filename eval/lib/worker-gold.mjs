import { parentPort, workerData } from 'node:worker_threads';
import { processGold } from './gold.mjs';
parentPort.on('message', (job) => {
  try { parentPort.postMessage({ seq: job.seq, row: processGold({ ...workerData, ...job }) }); } catch (e) { parentPort.postMessage({ seq: job.seq, error: String(e && e.stack || e) }); }
});
