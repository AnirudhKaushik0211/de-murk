// Worker for eval/tune.mjs: holds a shard of dev images (reduced to 512 px, with analysis and reference Lab cached) and scores Auto-correct constants.
import { parentPort, workerData } from 'node:worker_threads';
import path from 'node:path';
import { decodeFile } from './decode.mjs';
import { SETS } from '../precheck.mjs';
import { analyse, autoCorrectState } from '../../src/pipeline/analyse.mjs';
import { renderImage } from '../../src/pipeline/render.mjs';
import { downscale } from '../../src/pipeline/proxy.mjs';
import { labOfImage, meanDeltaE00Lab } from '../metrics/ciede.mjs';
const items = workerData.ids.map((id) => {
  const raw = downscale(decodeFile(path.join(workerData.dir, ...SETS.raw.split('/'), id + '.png')), 512);
  const ref = downscale(decodeFile(path.join(workerData.dir, ...SETS.reference.split('/'), id + '.png')), 512);
  return { id, raw, analysis: analyse(raw), refLab: labOfImage(ref) };
});
parentPort.postMessage({ ready: items.length });
parentPort.on('message', ({ auto }) => {
  const scores = items.map((it) => meanDeltaE00Lab(labOfImage(renderImage(it.raw, autoCorrectState(it.analysis, auto), it.analysis)), it.refLab));
  parentPort.postMessage({ scores });
});
