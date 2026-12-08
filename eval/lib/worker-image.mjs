import { parentPort, workerData } from 'node:worker_threads';
import { processImage, processChallenge } from './process-image.mjs';
parentPort.on('message', (job) => {
  try {
    const row = job.challenge ? processChallenge({ ...workerData, ...job }) : processImage({ ...workerData, ...job });
    parentPort.postMessage({ seq: job.seq, row });
  } catch (e) { parentPort.postMessage({ seq: job.seq, error: String(e && e.stack || e) }); }
});
