// AC-10b synthetic check of the depth transform (design 7.2), written as numbers for the evaluation report next to G2. Same cases as test/depth.test.mjs.
//   node eval/ac10b.mjs   (writes eval/results/ac10b-synthetic.json; refuses to overwrite)
import fs from 'node:fs';
import path from 'node:path';
import { ac10bExact, ac10bSimulated } from '../scripts/lib/depth-synth.mjs';
import { REPO_ROOT } from './lib/frozen-sources.mjs';
const out = path.join(REPO_ROOT, 'eval', 'results', 'ac10b-synthetic.json');
const res = { check: 'AC-10b, depth transform on synthetic scenes with known attenuation', exact: ac10bExact(), simulated: ac10bSimulated(), when: new Date().toISOString() };
res.pass = res.exact.within >= res.exact.required && res.simulated.within >= res.simulated.required;
fs.writeFileSync(out, JSON.stringify(res, null, 1) + '\n', { flag: 'wx' });
console.log(JSON.stringify(res));
