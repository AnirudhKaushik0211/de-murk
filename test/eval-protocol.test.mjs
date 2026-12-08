import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { bucketOf, splitOf, computeSplit, idListHash, DEV_BUCKETS } from '../eval/lib/split.mjs';
import { wilson, wilcoxonSignedRank, bootstrapMedianCI, kendallTauB, medianOf, pairedSummary, BOOTSTRAP } from '../eval/lib/stats.mjs';
import { normalisedDistance, normaliseText } from '../eval/lib/text.mjs';
import { diffFrozen, lockedOwners, validateFrozen, canonical, sha256, OWNERS } from '../eval/lib/frozen.mjs';
import { assertMayStart, Refusal } from '../eval/lib/guard.mjs';
import { createRecord, verifyChain, a3RowsFromHeldoutRecord, listRecords, readHeader, heldoutRecords } from '../eval/lib/records.mjs';
import { buildFrozen, frozenText } from '../eval/lib/frozen-sources.mjs';
import { buildRequests, expectedParams } from '../eval/make-requests.mjs';
import { scanFiles, scanTree, imageSignature } from '../scripts/precommit-scan.mjs';
import { genericAutoEnhance, histPercentile } from '../eval/lib/baselines.mjs';
import { processImage } from '../eval/lib/process-image.mjs';
import { tagStats, tagThresholds, tagsOf, TAGS } from '../eval/lib/tags.mjs';
import { AUTO } from '../src/pipeline/analyse.mjs';
import { pickCandidate, TUNING } from '../eval/tune.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'uwe-eval-'));

// ---------------- split ----------------
test('split: bucket = SHA-256(identifier) mod 10 as a big-endian 256-bit integer (independent computation)', () => {
  for (const id of ['100_img_', '10139', 'a', 'raw-0001', 'ünï']) {
    const digest = crypto.createHash('sha256').update(id, 'utf8').digest();
    let mod = 0;
    for (const byte of digest) mod = (mod * 256 + byte) % 10;
    assert.equal(bucketOf(id), mod, id);
  }
  assert.equal(bucketOf('a'), Number(BigInt('0xca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb') % 10n)); // SHA-256("a")
});
test('split: buckets 0, 1, 2 are dev and the rest held-out; deterministic and independent of input order', () => {
  assert.deepEqual([...DEV_BUCKETS], [0, 1, 2]);
  const ids = Array.from({ length: 500 }, (_, i) => `img_${i}`);
  const a = computeSplit(ids, ['c1', 'c2']);
  const b = computeSplit([...ids].reverse(), ['c2', 'c1']);
  assert.deepEqual(a, b);
  for (const id of a.dev) assert.ok(DEV_BUCKETS.includes(bucketOf(id)));
  for (const id of a.heldout) assert.ok(!DEV_BUCKETS.includes(bucketOf(id)));
  assert.equal(a.dev.length + a.heldout.length, 500);
  assert.equal(new Set([...a.dev, ...a.heldout]).size, 500);
  assert.ok(a.dev.length > 100 && a.dev.length < 200, `dev share ${a.dev.length}`);
  assert.equal(splitOf(a.dev[0]), 'dev');
});
test('split: duplicate identifiers are refused; the id-list hash is order independent', () => {
  assert.throws(() => computeSplit(['x', 'x'], []), /duplicate/);
  assert.equal(idListHash(['b', 'a']), idListHash(['a', 'b']));
  assert.equal(idListHash(['a', 'b']), crypto.createHash('sha256').update('a\nb').digest('hex'));
});
test('split: the committed eval/split.json equals the split recomputed from the identifier list of eval/data/dimensions.json (890 + 60)', () => {
  const dims = readJson('eval/data/dimensions.json');
  const committed = readJson('eval/split.json');
  const recomputed = computeSplit(dims.raw.map((r) => r.id), dims.challenging.map((r) => r.id));
  assert.deepEqual(committed, recomputed);
  assert.equal(committed.counts.raw, 890);
  assert.equal(committed.counts.challenge, 60);
  assert.equal(dims.reference.length, 890);
  assert.deepEqual(dims.raw.map((r) => r.id), dims.reference.map((r) => r.id));
  const all = new Set([...committed.dev, ...committed.heldout, ...committed.challenge]);
  assert.equal(all.size, 950, 'dev, held-out and challenge are disjoint');
});

// ---------------- statistics ----------------
test('Wilson interval: 5 of 10 gives 0.2366 to 0.7634 (hand computed); 0 of n and n of n stay in [0, 1]', () => {
  const w = wilson(5, 10);
  assert.ok(Math.abs(w.lo - 0.2366) < 1e-3 && Math.abs(w.hi - 0.7634) < 1e-3, JSON.stringify(w));
  const z = wilson(0, 10), o = wilson(10, 10);
  assert.ok(z.lo >= 0 && z.lo < 1e-9); assert.ok(z.hi > 0.25 && z.hi < 0.31);
  assert.ok(o.hi <= 1 && o.hi > 1 - 1e-9); assert.ok(o.lo > 0.69);
});
test('Wilcoxon signed-rank: textbook example (Siegel 15 pairs, W- = 10, W+ = 110) and exact p against brute-force enumeration', () => {
  const d = [6, 8, 14, 16, 23, 24, 28, 29, 41, -48, 49, 56, 60, 67, 75];
  const r = wilcoxonSignedRank(d);
  assert.equal(r.wPlus, 110); assert.equal(r.wMinus, 10); assert.equal(r.n, 15); assert.equal(r.method, 'exact');
  // brute force: all 2^15 sign assignments of ranks 1..15
  let le = 0;
  for (let mask = 0; mask < 1 << 15; mask++) { let w = 0; for (let k = 0; k < 15; k++) if (mask & (1 << k)) w += k + 1; if (w <= 10) le++; }
  assert.ok(Math.abs(r.p - Math.min(1, (2 * le) / 2 ** 15)) < 1e-12, `${r.p}`);
});
test('Wilcoxon signed-rank: ties use midranks and the normal approximation; zeros are dropped', () => {
  const r = wilcoxonSignedRank([15, -7, 5, 20, 0, -9, 17, -12, 5, -10]);
  assert.equal(r.n, 9); assert.equal(r.wPlus, 27); assert.equal(r.wMinus, 18); assert.equal(r.method, 'normal');
  assert.ok(r.p > 0.4 && r.p < 0.9, `${r.p}`);
});
test('bootstrap median interval: seeded, deterministic, brackets the sample median; seed and resample count are the pre-registered ones', () => {
  assert.equal(BOOTSTRAP.seed, 20260101); assert.equal(BOOTSTRAP.resamples, 10000);
  const v = Array.from({ length: 101 }, (_, i) => Math.sin(i * 1.7) * 10);
  const a = bootstrapMedianCI(v), b = bootstrapMedianCI(v);
  assert.deepEqual(a, b);
  assert.ok(a.lo <= medianOf(v) && medianOf(v) <= a.hi);
  assert.ok(bootstrapMedianCI(Array(50).fill(2)).lo === 2);
});
test('paired summary: lower-is-better differences, win rate and interval', () => {
  const first = Array.from({ length: 40 }, (_, i) => 5 + (i % 3) * 0.1), second = first.map((x) => x + 2);
  const s = pairedSummary(first, second);
  assert.equal(s.winRate, 1); assert.ok(Math.abs(s.medianImprovement - 2) < 1e-9); assert.ok(s.ci.lo > 1.9);
  const t = pairedSummary(second, first);
  assert.equal(t.winRate, 0); assert.ok(t.ci.hi < 0);
});
test('Kendall tau-b', () => {
  assert.ok(Math.abs(kendallTauB([1, 2, 3, 4], [10, 20, 30, 40]) - 1) < 1e-12);
  assert.ok(Math.abs(kendallTauB([1, 2, 3, 4], [40, 30, 20, 10]) + 1) < 1e-12);
  assert.ok(Math.abs(kendallTauB([1, 2, 3, 4], [1, 3, 2, 4]) - 4 / 6) < 1e-12);
});

// ---------------- requests and exemplars ----------------
test('requests: 60 requests, tier counts A 14, B 16, C 12, D 10, E 8, split 30 and 30 with the Appendix A id lists', () => {
  const { requests } = readJson('eval/requests.json');
  assert.equal(requests.length, 60);
  const count = (f) => requests.filter(f).length;
  for (const [t, n] of [['A', 14], ['B', 16], ['C', 12], ['D', 10], ['E', 8]]) assert.equal(count((r) => r.tier === t), n, t);
  const dev = 'R01 R03 R05 R07 R09 R11 R14 R15 R17 R21 R23 R26 R28 R31 R32 R33 R37 R38 R39 R40 R45 R46 R47 R48 R49 R53 R54 R55 R58 R59'.split(' ');
  const held = 'R02 R04 R06 R08 R10 R12 R13 R16 R18 R19 R20 R22 R24 R25 R27 R29 R30 R34 R35 R36 R41 R42 R43 R44 R50 R51 R52 R56 R57 R60'.split(' ');
  assert.deepEqual(requests.filter((r) => r.split === 'dev').map((r) => r.id), dev);
  assert.deepEqual(requests.filter((r) => r.split === 'heldout').map((r) => r.id), held);
  const tiers = (s) => ['A', 'B', 'C', 'D', 'E'].map((t) => count((r) => r.split === s && r.tier === t));
  assert.deepEqual(tiers('dev'), [7, 8, 6, 5, 4]); assert.deepEqual(tiers('heldout'), [7, 8, 6, 5, 4]);
  const heldReq = requests.filter((r) => r.split === 'heldout');
  assert.equal(heldReq.filter((r) => 'ABC'.includes(r.tier)).length, 21);
  assert.equal(heldReq.filter((r) => 'BC'.includes(r.tier)).length, 14);
  assert.equal(heldReq.filter((r) => 'AB'.includes(r.tier)).length, 15);
  assert.equal(heldReq.filter((r) => 'DE'.includes(r.tier)).length, 9);
});
test('requests: the committed file equals the generator output; every expected intent is in the 22-row table and its parameters follow delta = sign x f x FS', async () => {
  const committed = readJson('eval/requests.json');
  assert.deepEqual(committed.requests, buildRequests());
  const { INTENT_TABLE, FRACTIONS } = await import('../src/lang/plan.mjs');
  assert.equal(INTENT_TABLE.length, 22);
  const ids = new Set(INTENT_TABLE.map((r) => r.id));
  for (const r of committed.requests) {
    assert.ok(/^R\d\d$/.test(r.id) && r.text.length > 0 && r.tag);
    if (r.expected.kind === 'plan') for (const op of r.expected.ops) {
      assert.ok(ids.has(op.intent), op.intent);
      assert.ok(op.degree in FRACTIONS);
      assert.ok(op.params.length >= 1);
    } else { assert.equal(r.expected.noEdit, true); }
  }
  assert.deepEqual(expectedParams('brighter', 'lot'), [{ scope: 'global', param: 'exposure', delta: 1.2 }]); // 0.6 x 2 EV (design 7.3 worked example)
  assert.deepEqual(expectedParams('less_green', 'normal'), [{ scope: 'global', param: 'wb_tint', delta: 0.3 }]);
  assert.deepEqual(expectedParams('contrast_up', 'bit'), [{ scope: 'global', param: 'contrast', delta: 0.15 }]);
  assert.deepEqual(expectedParams('less_red', 'normal'), [{ scope: 'global', param: 'red_recovery', delta: -0.3 }]);
});
test('exemplars: no normalised exemplar equals a request or lies within normalised Levenshtein distance 0.25 of one', () => {
  const { requests } = readJson('eval/requests.json');
  const { exemplars } = readJson('eval/exemplars.json');
  let n = 0, nearest = 1;
  for (const [cls, list] of Object.entries(exemplars)) for (const e of list) {
    n++;
    for (const r of requests) {
      assert.notEqual(normaliseText(e), normaliseText(r.text), `${cls}: "${e}" equals ${r.id}`);
      const d = normalisedDistance(e, r.text);
      nearest = Math.min(nearest, d);
      assert.ok(d >= 0.25, `${cls}: "${e}" is ${d.toFixed(3)} from ${r.id} "${r.text}"`);
    }
  }
  assert.ok(n >= 100, `exemplar count ${n}`);
  assert.ok(nearest >= 0.25);
  for (const intent of ['less_green', 'saturation_up', 'brighter', 'clearer_water', 'propose_removal', 'clarify', 'refuse']) assert.ok(exemplars[intent].length >= 3, intent);
});
test('exemplar rule is effective: a near copy of a request is detected', () => {
  assert.ok(normalisedDistance('less green!', 'less green') < 0.25);
  assert.ok(normalisedDistance('make it a bit warmer', 'make it a touch warmer') < 0.25);
  assert.ok(normalisedDistance('reduce the green colour cast', 'less green') >= 0.25);
});

// ---------------- frozen-key ownership ----------------
const mkFrozen = () => ({ v: 1, keys: {
  'core.auto.redGain': { owner: 'core', value: 1.2 },
  'core.stats.bootstrap': { owner: 'core', value: { seed: 20260101, resamples: 10000 } },
  'A4.depth.transform': { owner: 'A4', value: { tMin: 0.2 } },
  'request.fractions': { owner: 'request', value: { bit: 0.15, normal: 0.3, lot: 0.6 } },
} });
const clone = (x) => JSON.parse(JSON.stringify(x));
test('frozen keys: every key of the committed params-frozen.json carries a valid owner and a matching prefix', () => {
  const f = readJson('eval/params-frozen.json');
  assert.deepEqual(validateFrozen(f), []);
  const owners = new Set(Object.values(f.keys).map((e) => e.owner));
  assert.deepEqual([...owners].sort(), [...OWNERS].sort());
  for (const [k, e] of Object.entries(f.keys)) assert.ok(k.startsWith(e.owner + '.'), k);
});
test('frozen keys: validateFrozen rejects a missing owner, an unknown owner and a prefix that does not match', () => {
  const a = mkFrozen(); delete a.keys['core.auto.redGain'].owner;
  assert.ok(validateFrozen(a).length >= 1);
  const b = mkFrozen(); b.keys['core.auto.redGain'].owner = 'everyone';
  assert.ok(validateFrozen(b).some((p) => /unknown owner/.test(p)));
  const c = mkFrozen(); c.keys['core.auto.redGain'].owner = 'A4';
  assert.ok(validateFrozen(c).some((p) => /must start with/.test(p)));
  assert.ok(validateFrozen({}).length === 1);
});
test('frozen keys: lock sets follow the decisions that have a held-out record', () => {
  assert.deepEqual([...lockedOwners([])], []);
  assert.deepEqual([...lockedOwners(['HO-1'])], ['core']);
  assert.deepEqual([...lockedOwners(['HO-1', 'HO-2'])].sort(), ['A4', 'core']);
  assert.deepEqual([...lockedOwners(['HO-1', 'HO-3b'])].sort(), ['core', 'request']);
});
test('frozen keys: REFUSAL when a locked core key changed, was removed, or a core key was added', () => {
  const prev = mkFrozen(); const lock = lockedOwners(['HO-1']);
  const changed = clone(prev); changed.keys['core.auto.redGain'].value = 1.3;
  assert.equal(diffFrozen(prev, changed, lock).ok, false);
  assert.match(diffFrozen(prev, changed, lock).violations[0], /locked key changed: core\.auto\.redGain/);
  const nested = clone(prev); nested.keys['core.stats.bootstrap'].value.seed = 1;
  assert.equal(diffFrozen(prev, nested, lock).ok, false);
  const removed = clone(prev); delete removed.keys['core.auto.redGain'];
  assert.match(diffFrozen(prev, removed, lock).violations[0], /removed/);
  const added = clone(prev); added.keys['core.auto.newKnob'] = { owner: 'core', value: 1 };
  assert.match(diffFrozen(prev, added, lock).violations[0], /added to locked owner/);
  const reowned = clone(prev); reowned.keys['core.auto.redGain'].owner = 'request';
  assert.equal(diffFrozen(prev, reowned, lock).ok, false);
});
test('frozen keys: unlocked owners may change (A4 and request after HO-1), identical files and reordered object keys pass', () => {
  const prev = mkFrozen(); const lock = lockedOwners(['HO-1']);
  const cur = clone(prev); cur.keys['A4.depth.transform'].value.tMin = 0.25; cur.keys['request.fractions'].value.lot = 0.7;
  const d = diffFrozen(prev, cur, lock);
  assert.equal(d.ok, true); assert.deepEqual(d.changed.sort(), ['A4.depth.transform', 'request.fractions']);
  assert.equal(diffFrozen(prev, clone(prev), lock).ok, true);
  const reordered = clone(prev); reordered.keys['core.stats.bootstrap'].value = { resamples: 10000, seed: 20260101 };
  assert.equal(diffFrozen(prev, reordered, lock).ok, true);
  assert.equal(canonical({ b: 1, a: [2, { d: 1, c: 2 }] }), '{"a":[2,{"c":2,"d":1}],"b":1}');
});
test('frozen keys: A4 locks after HO-2 and request locks after HO-3a/b/c', () => {
  const prev = mkFrozen();
  const a4 = clone(prev); a4.keys['A4.depth.transform'].value.tMin = 0.3;
  assert.equal(diffFrozen(prev, a4, lockedOwners(['HO-1'])).ok, true);
  assert.equal(diffFrozen(prev, a4, lockedOwners(['HO-1', 'HO-2'])).ok, false);
  const rq = clone(prev); rq.keys['request.fractions'].value.bit = 0.2;
  assert.equal(diffFrozen(prev, rq, lockedOwners(['HO-1', 'HO-2'])).ok, true);
  assert.equal(diffFrozen(prev, rq, lockedOwners(['HO-1', 'HO-3a'])).ok, false);
});
test('frozen keys: the committed params-frozen.json equals what the code and the sources produce (so a changed constant cannot go unnoticed)', () => {
  assert.equal(fs.readFileSync(path.join(root, 'eval/params-frozen.json'), 'utf8'), frozenText());
  const f = readJson('eval/params-frozen.json');
  for (const [k, v] of Object.entries(AUTO)) assert.equal(f.keys[`core.auto.${k}`].value, v, k);
});

// ---------------- guard: one held-out run per decision, locked keys, committed state ----------------
const gatesFile = () => readJson('eval/gates.json');
const okGit = { clean: true, problems: [] };
function sandbox() {
  const dir = tmpdir();
  const frozen = mkFrozen();
  const devHeader = { paramsFrozenSha256: sha256(canonical(frozen)), paramsFrozen: frozen };
  const dev = createRecord(dir, { split: 'dev', decision: 'DEV', kind: 'images', header: devHeader });
  dev.append({ id: 'x', arms: {} }); dev.finish({ rows: 1 });
  return { dir, frozen };
}
const opts = (dir, frozen, extra = {}) => ({ split: 'heldout', decision: 'HO-1', kind: 'images', recordsDir: dir, gates: gatesFile(), frozen, git: okGit, ...extra });
test('guard: a held-out run for a decision with no record may start when the files are committed and a dev record exists', () => {
  const { dir, frozen } = sandbox();
  assert.doesNotThrow(() => assertMayStart(opts(dir, frozen)));
});
test('guard: REFUSAL to start a second held-out run for a decision id that has a record (dummy record, any outcome, no override)', () => {
  const { dir, frozen } = sandbox();
  const rec = createRecord(dir, { split: 'heldout', decision: 'HO-1', kind: 'images', header: { paramsFrozen: frozen } }); // header only: a crashed run
  rec.abort();
  assert.throws(() => assertMayStart(opts(dir, frozen)), (e) => e instanceof Refusal && e.code === 'ALREADY_RUN');
  assert.throws(() => assertMayStart(opts(dir, frozen, { override: true, force: true })), (e) => e.code === 'ALREADY_RUN');
  assert.throws(() => assertMayStart(opts(dir, frozen, { git: { clean: true, problems: [] } })), /ALREADY_RUN/);
  // a record with a damaged header still counts
  const d2 = tmpdir(); fs.writeFileSync(path.join(d2, '0001-heldout-HO-1-images.jsonl'), 'not json');
  assert.equal(heldoutRecords(d2).length, 1);
  assert.throws(() => assertMayStart(opts(d2, frozen)), /ALREADY_RUN/);
});
test('guard: REFUSAL when a core key differs from the previous held-out record (HO-1 locked it) and for a decision that is not runnable or not registered', () => {
  const { dir, frozen } = sandbox();
  const rec = createRecord(dir, { split: 'heldout', decision: 'HO-1', kind: 'images', header: { paramsFrozen: frozen, paramsFrozenSha256: sha256(canonical(frozen)) } });
  rec.finish({ rows: 0 });
  const changed = clone(frozen); changed.keys['core.auto.redGain'].value = 9;
  const g = clone(gatesFile()); g.decisions.find((d) => d.id === 'HO-2').runnable = true; // pretend M8 made HO-2 runnable
  assert.throws(() => assertMayStart(opts(dir, changed, { decision: 'HO-2', gates: g })), (e) => e.code === 'LOCKED_KEY_CHANGED');
  const devDir = sandbox();
  const g2 = clone(gatesFile()); g2.decisions.find((d) => d.id === 'HO-3a').runnable = false; // a registered decision that is not runnable
  assert.throws(() => assertMayStart(opts(devDir.dir, devDir.frozen, { decision: 'HO-3a', gates: g2 })), (e) => e.code === 'DECISION_NOT_RUNNABLE');
  assert.throws(() => assertMayStart(opts(devDir.dir, devDir.frozen, { decision: 'HO-9' })), (e) => e.code === 'DECISION_NOT_REGISTERED');
  assert.throws(() => assertMayStart(opts(devDir.dir, devDir.frozen, { decision: 'HO-3b', kind: 'images' })), (e) => e.code === 'DECISION_KIND');
});
test('guard: REFUSAL when gates.json / params-frozen.json are not committed, when the frozen file is invalid, and when no dev record matches the parameters', () => {
  const { dir, frozen } = sandbox();
  assert.throws(() => assertMayStart(opts(dir, frozen, { git: { clean: false, problems: ['eval/gates.json has uncommitted changes'] } })), (e) => e.code === 'NOT_COMMITTED');
  const bad = clone(frozen); bad.keys['core.auto.redGain'].owner = 'nobody';
  assert.throws(() => assertMayStart(opts(dir, bad)), (e) => e.code === 'PARAMS_INVALID');
  const other = clone(frozen); other.keys['request.fractions'].value.bit = 0.99;
  assert.throws(() => assertMayStart(opts(dir, other)), (e) => e.code === 'NO_DEV_HISTORY');
});
test('guard: the dev split needs no held-out checks; an unknown split is refused', () => {
  const { dir, frozen } = sandbox();
  assert.doesNotThrow(() => assertMayStart({ split: 'dev', decision: 'DEV', kind: 'images', recordsDir: dir, gates: gatesFile(), frozen }));
  assert.throws(() => assertMayStart({ split: 'test', decision: 'x', kind: 'images', recordsDir: dir, gates: gatesFile(), frozen }), (e) => e.code === 'SPLIT');
});
test('guard: the real gates.json registers HO-1 (M7), HO-2 (M8) and HO-3a/b/c (M9, after the request keys were frozen) as the runnable decisions, each with its runner', () => {
  const g = gatesFile();
  assert.deepEqual(g.decisions.filter((d) => d.runnable).map((d) => d.id), ['HO-1', 'HO-2', 'HO-3a', 'HO-3b', 'HO-3c']);
  assert.deepEqual(g.decisions.filter((d) => d.id.startsWith('HO-3')).map((d) => d.runner), ['eval/run-gold.mjs', 'eval/run-parse.mjs', 'eval/run-parse.mjs']);
  assert.deepEqual(g.decisions.find((d) => d.id === 'HO-3a').reads, { decision: 'HO-1', arms: ['A3'] });
  assert.deepEqual(g.decisions.find((d) => d.id === 'HO-2').reads, { decision: 'HO-1', arms: ['A3'] });
  assert.deepEqual(g.gates.find((x) => x.id === 'G2').pass, { firstArm: 'A4', secondArm: 'A3', medianDe00ImprovementAtLeast: 0.3, bootstrapIntervalExcludesZero: true, shareWorseByMoreThan3De00AtMost: 0.05 });
  assert.equal(g.gates.find((x) => x.id === 'G2').nullWording, 'Monocular depth did not improve colour correction on underwater images.');
  assert.equal(g.gates.find((x) => x.id === 'G3').pass.perRequestGroupMedianDe00ImprovementAtLeast, 0.5);
  assert.equal(g.gates.find((x) => x.id === 'G1').pass.medianDe00ImprovementAtLeast, 1.0);
  assert.equal(g.gates.find((x) => x.id === 'G1').pass.winRateAtLeast, 0.55);
  assert.equal(g.gates.find((x) => x.id === 'G1').pass.medianPsnrNotWorseByMoreThanDb, 0.5);
  assert.equal(g.gates.find((x) => x.id === 'G1').nullWording, 'On UIEB, underwater-specific correction was not better than a generic auto-enhance against the references.');
});
test('records: files are exclusive-create, chained by the hash of the previous record, and an edit of an earlier record is detected', () => {
  const { dir } = sandbox();
  const r2 = createRecord(dir, { split: 'dev', decision: 'DEV', kind: 'images', header: {} });
  r2.append({ id: 'y' }); r2.finish({ rows: 1 });
  assert.deepEqual(verifyChain(dir), []);
  const recs = listRecords(dir);
  assert.equal(recs.length, 2);
  assert.equal(readHeader(recs[1].file).prevRecord, recs[0].name);
  assert.throws(() => fs.openSync(recs[0].file, 'wx'), /EEXIST/);
  fs.appendFileSync(recs[0].file, '{"type":"row","id":"tampered"}\n');
  assert.ok(verifyChain(dir).some((p) => /hash does not match/.test(p)));
});
test('records: A3 rows for later decisions are READ from the HO-1 held-out record, exactly as stored (not recomputed)', () => {
  const dir = tmpdir();
  const rec = createRecord(dir, { split: 'heldout', decision: 'HO-1', kind: 'images', header: {} });
  rec.append({ id: 'img1', arms: { A3: { de00: 123.456, psnr: 1 }, A1: { de00: 1 } } });
  rec.append({ id: 'img2', arms: { A3: { de00: 7.5, psnr: 2 } } });
  rec.append({ set: 'challenge', id: 'c1', arms: { A3: { uciqe: 1 } } });
  rec.finish({});
  const rows = a3RowsFromHeldoutRecord(dir);
  assert.deepEqual(rows.map((r) => [r.id, r.de00]), [['img1', 123.456], ['img2', 7.5]]);
  assert.throws(() => a3RowsFromHeldoutRecord(tmpdir()), /no held-out record/);
});
test('run-images.mjs and run-parse.mjs contain no override or force flag and no exception branch around the guard', () => {
  for (const f of ['eval/run-images.mjs', 'eval/run-parse.mjs', 'eval/run-gold.mjs']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!/--(force|override|retry|again|allow-rerun)/i.test(src), f);
    assert.ok(src.includes('assertMayStart'), f);
  }
});

// ---------------- pre-commit scan and ignore rules ----------------
const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const jpg = Buffer.from('ffd8ffe000104a46494600010100', 'hex');
test('pre-commit scan: rejects image extensions and image content (even when renamed) under eval/, accepts json and md, ignores other folders', () => {
  const bad = scanFiles([
    { path: 'eval/raw/1.png', head: png }, { path: 'eval/x/y.JPG', head: jpg }, { path: 'eval/notes.txt', head: png }, { path: 'eval/a/b.json', head: jpg },
    { path: 'eval/a.gif', head: Buffer.from('GIF89a..') }, { path: 'eval/a.webp', head: Buffer.alloc(0) },
  ]);
  assert.equal(bad.length, 6, bad.join('\n'));
  assert.deepEqual(scanFiles([{ path: 'eval/results/a.json', head: Buffer.from('{"a":1}') }, { path: 'eval/DATA-SOURCES.md', head: Buffer.from('# x') }, { path: 'docs/screenshots/a.png', head: png }, { path: 'src/a.mjs', head: Buffer.from('//') }]), []);
  assert.equal(imageSignature(Buffer.from('RIFF....WEBPVP8 ')), 'webp');
  assert.equal(imageSignature(Buffer.from('plain text file')), null);
});
function gitRepo() {
  const d = tmpdir();
  const g = (...a) => execFileSync('git', a, { cwd: d, stdio: ['ignore', 'pipe', 'pipe'] });
  g('init', '-q'); g('config', 'user.email', 't@example.invalid'); g('config', 'user.name', 't'); g('config', 'core.autocrlf', 'false');
  fs.copyFileSync(path.join(root, '.gitignore'), path.join(d, '.gitignore'));
  return { d, g };
}
test('pre-commit scan, end to end in a temporary repository: staged PNG under eval/ is rejected with exit code 1, a json is accepted', () => {
  const { d, g } = gitRepo();
  fs.mkdirSync(path.join(d, 'eval'), { recursive: true });
  fs.writeFileSync(path.join(d, 'eval', 'ok.json'), '{}');
  fs.writeFileSync(path.join(d, 'eval', 'renamed.dat'), Buffer.concat([png, Buffer.alloc(32)]));
  g('add', '-f', 'eval/ok.json');
  const run = () => { try { return { code: 0, out: execFileSync('node', [path.join(root, 'scripts', 'precommit-scan.mjs')], { cwd: d, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e) { return { code: e.status, out: String(e.stderr) }; } };
  assert.equal(run().code, 0);
  g('add', '-f', 'eval/renamed.dat');
  const r = run();
  assert.equal(r.code, 1); assert.match(r.out, /renamed\.dat.*png image/);
  g('reset', '-q', 'eval/renamed.dat');
  fs.writeFileSync(path.join(d, 'eval', 'pic.png'), Buffer.concat([png, Buffer.alloc(32)]));
  g('add', '-f', 'eval/pic.png');
  assert.equal(run().code, 1);
});
test('.gitignore ignores image files under eval/ but not result json files', () => {
  const { d } = gitRepo();
  fs.mkdirSync(path.join(d, 'eval', 'deep'), { recursive: true });
  const ignored = (p) => { try { execFileSync('git', ['check-ignore', '-q', p], { cwd: d }); return true; } catch { return false; } };
  for (const p of ['eval/a.png', 'eval/deep/b.JPG'.toLowerCase(), 'eval/deep/c.jpeg', 'eval/d.gif', 'eval/e.webp', 'eval/f.bmp', 'eval/g.tiff', 'eval/h.rar', 'eval/i.zip']) assert.equal(ignored(p), true, p);
  for (const p of ['eval/results/a.json', 'eval/split.json', 'eval/DATA-SOURCES.md', 'docs/screenshots/x.png']) assert.equal(ignored(p), false, p);
});
test('the repository itself: no tracked or untracked-but-addable file under eval/ is an image', () => {
  const names = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', '--', 'eval'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const files = names.map((n) => ({ path: n, head: fs.readFileSync(path.join(root, n)).subarray(0, 64) }));
  assert.ok(files.length > 10);
  assert.deepEqual(scanFiles(files), []);
});

test('scanTree: finds an image (even renamed) in a working tree under eval/ and passes a clean tree; run-images.mjs calls it', () => {
  const d = tmpdir();
  fs.mkdirSync(path.join(d, 'eval', 'x'), { recursive: true });
  fs.writeFileSync(path.join(d, 'eval', 'x', 'a.json'), '{}');
  assert.deepEqual(scanTree(d), []);
  fs.writeFileSync(path.join(d, 'eval', 'x', 'b.dat'), Buffer.concat([jpg, Buffer.alloc(16)]));
  assert.equal(scanTree(d).length, 1);
  assert.ok(fs.readFileSync(path.join(root, 'eval/run-images.mjs'), 'utf8').includes('scanTree(REPO_ROOT)'));
});

// ---------------- baselines, tags and the per-image function on synthetic files ----------------
const solid = (w, h, f) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; const [r, g, b] = f(x, y); data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; } return { width: w, height: h, data }; };
test('A1 generic auto-enhance: per-channel 0.5/99.5 percentile stretch then one luma stretch (hand-built case), constant image unchanged', () => {
  const hist = new Uint32Array(256); hist[10] = 50; hist[200] = 50;
  assert.equal(histPercentile(hist, 100, 0.005), 10); assert.equal(histPercentile(hist, 100, 0.995), 200);
  const img = solid(20, 10, (x) => (x < 10 ? [10, 20, 30] : [200, 180, 160]));
  const out = genericAutoEnhance(img);
  const px = (i) => [out.data[4 * i], out.data[4 * i + 1], out.data[4 * i + 2]];
  assert.deepEqual(px(0), [0, 0, 0]); assert.deepEqual(px(10), [255, 255, 255]);
  const flat = solid(8, 8, () => [90, 90, 90]);
  assert.deepEqual(Array.from(genericAutoEnhance(flat).data), Array.from(flat.data));
});
test('A1: a channel with range below 1 is left unchanged; hue is kept by the second step (one affine map for all channels)', () => {
  const img = solid(16, 16, (x) => [x * 10, 100, 50]); // G and B constant
  const out = genericAutoEnhance(img);
  assert.ok(Array.from({ length: 256 }, (_, i) => out.data[4 * i + 1]).every((v) => v === out.data[1]));
});
test('tags: thresholds are the 30 % extreme of the dev statistics and tagsOf applies them', () => {
  const stats = Array.from({ length: 100 }, (_, i) => ({ L: i, Lstd: i, a: i, b: i, chroma: i, dark: i, rg: i }));
  const t = tagThresholds(stats);
  assert.ok(Math.abs(t.green.threshold - 29.7) < 1e-9); assert.ok(Math.abs(t.hazy.threshold - 69.3) < 1e-9);
  assert.deepEqual(Object.keys(t).sort(), Object.keys(TAGS).sort());
  assert.deepEqual(tagsOf({ L: 10, Lstd: 90, a: 90, b: 90, chroma: 90, dark: 95, rg: 90 }, t).sort(), ['dark', 'hazy']);
});
test('tags: statistics of a uniform grey image', () => {
  const s = tagStats(solid(40, 40, () => [128, 128, 128]));
  assert.ok(Math.abs(s.a) < 0.05 && Math.abs(s.b) < 0.05 && s.chroma < 0.1 && s.Lstd < 1e-3 && Math.abs(s.rg - 1) < 1e-9);
});
test('processImage on synthetic files: PNG, and a JPEG stored under a .png name (decoded by magic bytes); arms A0 to A3 and A9 give finite numbers; A0 is the raw image', () => {
  const dir = tmpdir();
  for (const sub of ['raw/raw-890', 'reference/reference-890', 'challenging/challenging-60']) fs.mkdirSync(path.join(dir, ...sub.split('/')), { recursive: true });
  const w = 72, h = 48;
  const make = (tint) => solid(w, h, (x, y) => [Math.min(255, 60 + x + tint[0]), Math.min(255, 110 + y + tint[1]), Math.min(255, 130 + ((x + y) >> 1) + tint[2])]);
  const writePng = (file, img) => { const p = new PNG({ width: w, height: h }); Buffer.from(img.data.buffer).copy(p.data); fs.writeFileSync(file, PNG.sync.write(p)); };
  const raw = make([0, 0, 0]), ref = make([60, 10, 0]);
  writePng(path.join(dir, 'raw/raw-890/s1.png'), raw);
  writePng(path.join(dir, 'reference/reference-890/s1.png'), ref);
  fs.writeFileSync(path.join(dir, 'raw/raw-890/s2.png'), Buffer.from(jpeg.encode({ width: w, height: h, data: Buffer.from(raw.data.buffer) }, 95).data)); // JPEG data under a .png name
  fs.writeFileSync(path.join(dir, 'reference/reference-890/s2.png'), Buffer.from(jpeg.encode({ width: w, height: h, data: Buffer.from(ref.data.buffer) }, 95).data));
  const arms = ['A0', 'A1', 'A2', 'A3', 'A9'];
  for (const id of ['s1', 's2']) {
    const row = processImage({ dir, id, auto: AUTO, arms });
    for (const a of arms) for (const v of Object.values(row.arms[a])) assert.ok(Number.isFinite(v), `${id} ${a}`);
    assert.ok(row.arms.A0.de00 > 0);
    assert.ok(row.oracle && 'red_recovery' in row.oracle);
    assert.equal(row.w, w);
  }
  assert.deepEqual(processImage({ dir, id: 's1', auto: AUTO, arms }), processImage({ dir, id: 's1', auto: AUTO, arms }), 'deterministic');
});

// ---------------- tuning rule (eval/TUNING-PROTOCOL.md) ----------------
test('tuning: a candidate must beat the current score by more than 0.01 dE00; the lowest objective wins; ties keep the earlier candidate', () => {
  const c = (value, score) => ({ value, score });
  assert.equal(pickCandidate(0.1, 5, [c(0, 4.995), c(0.3, 4.991)]).value, 0.1, 'improvement of 0.009 is noise');
  assert.equal(pickCandidate(0.1, 5, [c(0, 4.9), c(0.3, 4.5), c(0.6, 4.5)]).value, 0.3, 'lowest wins, tie keeps the earlier one');
  assert.equal(pickCandidate(0.1, 5, [c(0, 5.2), c(0.3, 6)]).value, 0.1, 'worse candidates never win');
});
test('tuning: the declared order and grids match eval/TUNING-PROTOCOL.md and never include the held-out split', () => {
  assert.deepEqual(TUNING.order.map(([k]) => k), ['hazeGain', 'wbStrength', 'levelsStrength', 'clip', 'redGain', 'contrast', 'saturation']);
  const md = fs.readFileSync(path.join(root, 'eval/TUNING-PROTOCOL.md'), 'utf8');
  assert.ok(md.includes('0, 0.1, 0.3, 0.6, 1.0') && md.includes('0.002, 0.005, 0.01, 0.02') && md.includes('0.6, 1.2, 1.8'));
  const src = fs.readFileSync(path.join(root, 'eval/tune.mjs'), 'utf8');
  assert.ok(src.includes('split.dev') && !/split\.heldout|heldout/.test(src.replace(/Uses only the dev split; it cannot be pointed at the held-out split\./, '')));
});