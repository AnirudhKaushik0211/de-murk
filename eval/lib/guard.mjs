// Start-of-run guard (eval-plan 7 run discipline, 9.6). There is no override flag and no exception branch: every check throws a Refusal.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { heldoutRecords, listRecords, previousHeldoutFrozen, readHeader, readLines } from './records.mjs';
import { diffFrozen, lockedOwners, validateFrozen, canonical, sha256 } from './frozen.mjs';
export class Refusal extends Error { constructor(code, message) { super(`${code}: ${message}`); this.code = code; } }
export const fileSha256 = (file) => sha256(fs.readFileSync(file));
export function gitState(repoRoot, relPaths) {
  const run = (args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const problems = [];
  for (const p of relPaths) {
    try { run(['ls-files', '--error-unmatch', '--', p]); } catch { problems.push(`${p} is not committed`); continue; }
    if (run(['status', '--porcelain', '--', p]).trim()) problems.push(`${p} has uncommitted changes`);
  }
  return { clean: problems.length === 0, problems };
}
export function gitHead(repoRoot) { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim(); }
export function gitDirty(repoRoot) { return execFileSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8' }).trim(); }
export const COMMITTED_BEFORE_HELDOUT = ['eval/gates.json', 'eval/params-frozen.json', 'eval/split.json', 'eval/requests.json'];
// opts: { split, decision, kind, recordsDir, gates (object), frozen (object, the committed params-frozen.json), paramsPath, repoRoot, git (injectable) }
export function assertMayStart(opts) {
  const { split, decision, kind, recordsDir, gates, frozen } = opts;
  const probs = validateFrozen(frozen);
  if (probs.length) throw new Refusal('PARAMS_INVALID', probs.join('; '));
  if (split === 'dev') return { locked: [] };
  if (split !== 'heldout') throw new Refusal('SPLIT', `unknown split ${split}`);
  const reg = (gates.decisions || []).find((d) => d.id === decision);
  if (!reg) throw new Refusal('DECISION_NOT_REGISTERED', `${decision} is not registered in gates.json`);
  if (reg.kind !== kind) throw new Refusal('DECISION_KIND', `${decision} is a ${reg.kind} decision, not ${kind}`);
  if (reg.runnable === false) throw new Refusal('DECISION_NOT_RUNNABLE', `${decision} cannot run in this build (${reg.note || 'later milestone'})`);
  // one held-out run per decision id: any record of any outcome (a crashed run that wrote its header counts)
  const earlier = heldoutRecords(recordsDir).filter((r) => r.decision === decision || r.decision === null);
  if (earlier.length) throw new Refusal('ALREADY_RUN', `${decision} already has a held-out record (${earlier.map((r) => r.name).join(', ')}); a held-out run is never repeated`);
  const git = opts.git || gitState(opts.repoRoot, COMMITTED_BEFORE_HELDOUT);
  if (!git.clean) throw new Refusal('NOT_COMMITTED', git.problems.join('; '));
  // frozen keys: diff against the copy stored in the previous held-out record
  const prev = previousHeldoutFrozen(recordsDir);
  const decided = [...new Set(heldoutRecords(recordsDir).map((r) => r.decision))];
  const locked = lockedOwners(decided);
  if (prev) {
    const d = diffFrozen(prev.frozen, frozen, locked);
    if (!d.ok) throw new Refusal('LOCKED_KEY_CHANGED', `${d.violations.join('; ')} (compared with ${prev.record})`);
  }
  // dev history for the frozen parameters
  const hash = sha256(canonical(frozen));
  const dev = listRecords(recordsDir).filter((r) => r.split === 'dev' && r.kind === kind).some((r) => {
    try { const h = readHeader(r.file); const lines = readLines(r.file); return h.paramsFrozenSha256 === hash && lines[lines.length - 1].type === 'footer'; } catch { return false; }
  });
  if (!dev) throw new Refusal('NO_DEV_HISTORY', 'no completed dev record exists for the current params-frozen.json');
  return { locked: [...locked], previous: prev ? prev.record : null, paramsFrozenSha256: hash };
}
