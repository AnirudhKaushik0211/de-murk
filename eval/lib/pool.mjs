// Small worker-thread pool: results are delivered in input order, so records are written in a fixed order whatever the thread timing.
import { Worker } from 'node:worker_threads';
export async function runPool({ jobs, workerFile, workerData, size, onRow }) {
  if (size <= 1) {
    if (workerFile !== 'inline') { // M9: a custom job module ({ worker: URL of a worker file, module: URL of a module exporting process(job) })
      const mod = await import(workerFile.module);
      for (let i = 0; i < jobs.length; i++) onRow(mod.process({ ...workerData, ...jobs[i] }), i);
      return;
    }
    const mod = await import('./process-image.mjs');
    for (let i = 0; i < jobs.length; i++) {
      const j = jobs[i];
      onRow(j.challenge ? mod.processChallenge({ ...workerData, ...j }) : mod.processImage({ ...workerData, ...j }), i);
    }
    return;
  }
  const results = new Array(jobs.length);
  let next = 0, emitted = 0, failed = null;
  await new Promise((resolve, reject) => {
    const workers = [];
    const flush = () => { while (emitted < jobs.length && results[emitted] !== undefined) { onRow(results[emitted], emitted); results[emitted] = null; emitted++; } };
    const give = (w) => {
      if (failed) return;
      if (next < jobs.length) { w.postMessage({ ...jobs[next], seq: next }); next++; }
      else if (emitted >= jobs.length) { workers.forEach((x) => x.terminate()); resolve(); }
    };
    for (let k = 0; k < size; k++) {
      const w = new Worker(workerFile === 'inline' ? new URL('./worker-image.mjs', import.meta.url) : workerFile.worker, { workerData });
      workers.push(w);
      w.on('message', (m) => {
        if (m.error) { failed = new Error(m.error); workers.forEach((x) => x.terminate()); reject(failed); return; }
        results[m.seq] = m.row; flush(); give(w);
        if (emitted >= jobs.length) { workers.forEach((x) => x.terminate()); resolve(); }
      });
      w.on('error', (e) => { failed = e; reject(e); });
      give(w);
    }
  });
}
