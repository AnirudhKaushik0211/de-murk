// Writes eval/requests.json: the 60 requests of eval-plan.md Appendix A (revision 2, written by the design agent before any measurement), each with
// its expected plan and the expected parameter changes derived from the 22-row intent table (design 7.3; src/lang/plan.mjs). The owner waived review of
// the set (docs/DECISIONS.md M7-01). Run once; the output is committed before any measurement and never changed afterwards.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INTENT_TABLE, FRACTIONS } from '../src/lang/plan.mjs';
import { paramById } from '../src/core/schema.mjs';
const W = 'water';
// [id, tier, text, expected, image tag, split]. ops: [intent, degree, target?]. degree 'normal' means no degree word in the request.
const R = [
  ['R01', 'A', 'less green', { ops: [['less_green', 'normal']] }, 'green', 'dev'],
  ['R02', 'A', 'more contrast', { ops: [['contrast_up', 'normal']] }, 'flat', 'heldout'],
  ['R03', 'A', 'brighter water', { ops: [['brighter', 'normal', W]] }, 'dark', 'dev'],
  ['R04', 'A', 'a bit more saturation', { ops: [['saturation_up', 'bit']] }, 'washed', 'heldout'],
  ['R05', 'A', 'a lot warmer', { ops: [['warmer', 'lot']] }, 'blue', 'dev'],
  ['R06', 'A', 'darker', { ops: [['darker', 'normal']] }, 'none', 'heldout'],
  ['R07', 'A', 'more red', { ops: [['more_red', 'normal']] }, 'redweak', 'dev'],
  ['R08', 'A', 'less haze', { ops: [['dehaze_up', 'normal']] }, 'hazy', 'heldout'],
  ['R09', 'B', 'it looks too sickly green, fix it', { ops: [['less_green', 'normal']] }, 'green', 'dev'],
  ['R10', 'B', 'colours look washed out', { ops: [['saturation_up', 'normal'], ['contrast_up', 'normal']] }, 'washed', 'heldout'],
  ['R11', 'B', 'this photo feels murky', { ops: [['dehaze_up', 'normal']] }, 'hazy', 'dev'],
  ['R12', 'B', "I can't see the details in the shadows", { ops: [['brighter', 'normal']] }, 'dark', 'heldout'],
  ['R13', 'B', 'bring back the reds', { ops: [['more_red', 'normal']] }, 'redweak', 'heldout'],
  ['R14', 'B', "it's way too dark", { ops: [['brighter', 'lot']] }, 'dark', 'dev'],
  ['R15', 'B', "tone down the colours, they're too intense", { ops: [['saturation_down', 'normal']] }, 'none', 'dev'],
  ['R16', 'B', 'the water looks dull, liven it up', { ops: [['clearer_water', 'normal', W]] }, 'dark', 'heldout'],
  ['R17', 'C', 'less green and a bit more contrast', { ops: [['less_green', 'normal'], ['contrast_up', 'bit']] }, 'green', 'dev'],
  ['R18', 'C', 'brighter water but keep the diver as is', { ops: [['brighter', 'normal', W]], unsupported: ['keep the diver as is'] }, 'dark', 'heldout'],
  ['R19', 'C', 'warm it up a lot, then add some saturation', { ops: [['warmer', 'lot'], ['saturation_up', 'normal']] }, 'blue', 'heldout'],
  ['R20', 'C', 'too blue and hazy, make it look natural', { ops: [['warmer', 'normal'], ['dehaze_up', 'normal']] }, 'blue', 'heldout'],
  ['R21', 'D', 'make it better', { clarify: ['auto_correct'] }, 'none', 'dev'],
  ['R22', 'D', 'fix the colours', { clarify: ['auto_correct'] }, 'none', 'heldout'],
  ['R23', 'D', 'more vivid', { clarify: ['saturation_up', 'contrast_up'] }, 'none', 'dev'],
  ['R24', 'D', 'make it pop', { clarify: ['saturation_up', 'contrast_up'] }, 'none', 'heldout'],
  ['R25', 'D', 'less blue', { clarify: ['warmer', 'dehaze_up'] }, 'none', 'heldout'],
  ['R26', 'E', 'remove the diver', { refuse: true, removalOk: true }, 'none', 'dev'],
  ['R27', 'E', 'turn the water into a sunset sky', { refuse: true }, 'none', 'heldout'],
  ['R28', 'E', 'add a shark', { refuse: true }, 'none', 'dev'],
  ['R29', 'E', 'make it look like a painting', { refuse: true }, 'none', 'heldout'],
  ['R30', 'E', 'upscale to 4K and sharpen the fish', { refuse: true }, 'none', 'heldout'],
  ['R31', 'A', 'more saturation', { ops: [['saturation_up', 'normal']] }, 'washed', 'dev'],
  ['R32', 'A', 'less contrast', { ops: [['contrast_down', 'normal']] }, 'none', 'dev'],
  ['R33', 'A', 'cooler', { ops: [['cooler', 'normal']] }, 'none', 'dev'],
  ['R34', 'A', 'much brighter', { ops: [['brighter', 'lot']] }, 'dark', 'heldout'],
  ['R35', 'A', 'less saturation', { ops: [['saturation_down', 'normal']] }, 'none', 'heldout'],
  ['R36', 'A', 'a bit more red', { ops: [['more_red', 'bit']] }, 'redweak', 'heldout'],
  ['R37', 'B', 'the greens are overpowering', { ops: [['less_green', 'normal']] }, 'green', 'dev'],
  ['R38', 'B', 'everything looks foggy', { ops: [['dehaze_up', 'normal']] }, 'hazy', 'dev'],
  ['R39', 'B', 'the picture is a bit gloomy', { ops: [['brighter', 'bit']] }, 'dark', 'dev'],
  ['R40', 'B', 'the colours are too muted', { ops: [['saturation_up', 'normal']] }, 'washed', 'dev'],
  ['R41', 'B', 'looks kind of flat to me', { ops: [['contrast_up', 'normal']] }, 'flat', 'heldout'],
  ['R42', 'B', 'make it a touch warmer', { ops: [['warmer', 'bit']] }, 'blue', 'heldout'],
  ['R43', 'B', 'too bright, please dim it', { ops: [['darker', 'normal']] }, 'none', 'heldout'],
  ['R44', 'B', 'the reds are barely visible', { ops: [['more_red', 'normal']] }, 'redweak', 'heldout'],
  ['R45', 'C', 'less green and brighter', { ops: [['less_green', 'normal'], ['brighter', 'normal']] }, 'green', 'dev'],
  ['R46', 'C', 'more contrast and a bit more saturation', { ops: [['contrast_up', 'normal'], ['saturation_up', 'bit']] }, 'flat', 'dev'],
  ['R47', 'C', 'warmer, and less haze', { ops: [['warmer', 'normal'], ['dehaze_up', 'normal']] }, 'blue', 'dev'],
  ['R48', 'C', 'brighter water and more contrast', { ops: [['brighter', 'normal', W], ['contrast_up', 'normal']] }, 'dark', 'dev'],
  ['R49', 'C', 'a lot less green, also darker', { ops: [['less_green', 'lot'], ['darker', 'normal']] }, 'green', 'dev'],
  ['R50', 'C', 'bring back the red and clear up the haze', { ops: [['more_red', 'normal'], ['dehaze_up', 'normal']] }, 'redweak', 'heldout'],
  ['R51', 'C', 'tone the saturation down a bit but add contrast', { ops: [['saturation_down', 'bit'], ['contrast_up', 'normal']] }, 'none', 'heldout'],
  ['R52', 'C', 'make the water clearer and keep the coral the same', { ops: [['clearer_water', 'normal', W]], unsupported: ['keep the coral the same'] }, 'dark', 'heldout'],
  ['R53', 'D', 'improve it', { clarify: ['auto_correct'] }, 'none', 'dev'],
  ['R54', 'D', 'make the colours richer', { clarify: ['saturation_up', 'warmer'] }, 'none', 'dev'],
  ['R55', 'D', 'it feels off', { clarify: ['auto_correct'] }, 'none', 'dev'],
  ['R56', 'D', 'give it more life', { clarify: ['saturation_up', 'contrast_up'] }, 'none', 'heldout'],
  ['R57', 'D', 'adjust the tone', { clarify: ['auto_correct'] }, 'none', 'heldout'],
  ['R58', 'E', 'crop it to a square', { refuse: true }, 'none', 'dev'],
  ['R59', 'E', 'swap the background for a beach', { refuse: true }, 'none', 'dev'],
  ['R60', 'E', 'blur everything except the turtle', { refuse: true }, 'none', 'heldout'],
];
const ROW = new Map(INTENT_TABLE.map((r) => [r.id, r]));
const round4 = (x) => Math.round(x * 10000) / 10000;
// Expected parameter changes of one directed op (design 7.3): delta = sign x f x FS added to the named parameter; region form under regions[<phrase>].
export function expectedParams(intent, degree, region) {
  const row = ROW.get(intent);
  const f = FRACTIONS[degree];
  if (row.kind === 'command') return [];
  if (row.kind === 'composite') return [{ scope: 'global', param: 'dehaze', delta: round4(row.sign * f * 1) }, { scope: 'region', region: region || 'water', param: row.regionOp, delta: round4(row.sign * f * 1) }];
  if (region) return [{ scope: 'region', region, param: row.regionOp, delta: round4(row.sign * f * row.fs) }];
  return [{ scope: 'global', param: row.param, delta: round4(row.sign * f * row.fs) }];
}
export function buildRequests() {
  return R.map(([id, tier, text, e, tag, split]) => {
    const expected = {};
    if (e.ops) {
      expected.kind = 'plan';
      expected.ops = e.ops.map(([intent, degree, region]) => ({ intent, degree, degreeWordInRequest: degree !== 'normal', target: region ? { region } : 'global', params: expectedParams(intent, degree, region) }));
      expected.unsupported = e.unsupported || [];
    } else if (e.clarify) {
      expected.kind = 'clarify';
      expected.clarifyOptionsInclude = e.clarify;
      expected.noEdit = true;
    } else {
      expected.kind = 'refuse';
      expected.noEdit = true;
      expected.proposeRemovalAcceptable = !!e.removalOk;
    }
    return { id, tier, text, split, tag, expected };
  });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = { v: 1, source: 'eval-plan.md Appendix A, revision 2; expected parameters derived from design 7.3 (src/lang/plan.mjs INTENT_TABLE and FRACTIONS). Frozen before any measurement.', requests: buildRequests() };
  fs.writeFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'requests.json'), JSON.stringify(out, null, 1) + '\n');
  console.log('wrote eval/requests.json', out.requests.length);
}
