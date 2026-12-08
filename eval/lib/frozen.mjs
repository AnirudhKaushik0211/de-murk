// Frozen-key ownership (eval-plan 7). eval/params-frozen.json: { v, keys: { "<owner>.<name>": { owner, value } } }.
// Owners: core (arms A0 to A3 and the metrics, split, downscale, tags), A4 (depth), request (arms A5 to A8).
// A decision locks the owner(s) below once it has a held-out record. The runner diffs the committed file against the copy stored in the previous
// held-out record and refuses to start if a locked key differs, was added to a locked owner, or was removed. There is no override.
import crypto from 'node:crypto';
export const OWNERS = Object.freeze(['core', 'A4', 'request']);
// Which owners each decision's held-out record locks. core is locked from HO-1 on, A4 once HO-2 has run, request once any of HO-3a/b/c has run.
export const LOCKS = Object.freeze({
  'HO-1': ['core'],
  'HO-2': ['core', 'A4'],
  'HO-3a': ['core', 'request'],
  'HO-3b': ['core', 'request'],
  'HO-3c': ['core', 'request'],
  'HO-3s': ['core', 'request'],
});
export function lockedOwners(decisionsWithRecords) {
  const out = new Set();
  for (const d of decisionsWithRecords) {
    // an unknown decision id (for example a later HO-1b) locks the owner named in gates.json; a conservative default locks everything
    for (const o of LOCKS[d] || OWNERS) out.add(o);
  }
  return out;
}
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v === undefined ? null : v);
}
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export function validateFrozen(f) {
  const problems = [];
  if (!f || typeof f !== 'object' || f.v !== 1 || !f.keys || typeof f.keys !== 'object') return ['not a params-frozen file (needs v: 1 and keys)'];
  for (const [k, e] of Object.entries(f.keys)) {
    if (!e || typeof e !== 'object' || !('owner' in e) || !('value' in e)) { problems.push(`${k}: entry needs owner and value`); continue; }
    if (!OWNERS.includes(e.owner)) problems.push(`${k}: unknown owner ${JSON.stringify(e.owner)}`);
    else if (!k.startsWith(`${e.owner}.`)) problems.push(`${k}: key must start with its owner "${e.owner}."`);
  }
  return problems;
}
// Returns { ok, violations, changed, added, removed }. `locked` is a Set (or array) of owner names.
export function diffFrozen(prev, cur, locked) {
  const lock = new Set(locked);
  const violations = [], changed = [], added = [], removed = [];
  for (const [k, e] of Object.entries(prev.keys)) {
    const c = cur.keys[k];
    if (!c) { removed.push(k); if (lock.has(e.owner)) violations.push(`locked key removed: ${k} (owner ${e.owner})`); continue; }
    if (c.owner !== e.owner) { changed.push(k); if (lock.has(e.owner) || lock.has(c.owner)) violations.push(`locked key changed owner: ${k} (${e.owner} -> ${c.owner})`); continue; }
    if (canonical(c.value) !== canonical(e.value)) { changed.push(k); if (lock.has(e.owner)) violations.push(`locked key changed: ${k} (owner ${e.owner})`); }
  }
  for (const [k, c] of Object.entries(cur.keys)) {
    if (!prev.keys[k]) { added.push(k); if (lock.has(c.owner)) violations.push(`key added to locked owner: ${k} (owner ${c.owner})`); }
  }
  return { ok: violations.length === 0, violations, changed, added, removed };
}
