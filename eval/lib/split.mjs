// Dev / held-out split (eval-plan 3). Unit: the UIEB raw identifier (file name stem). bucket = SHA-256(identifier) mod 10, the digest read as a
// 256-bit big-endian integer. Buckets 0, 1, 2 are DEV; 3 to 9 are HELD-OUT. The 60 challenging images are a third set (CHALLENGE), excluded from every gate.
import crypto from 'node:crypto';
export const DEV_BUCKETS = Object.freeze([0, 1, 2]);
export const sha256Hex = (s) => crypto.createHash('sha256').update(s).digest('hex');
export function bucketOf(id) {
  return Number(BigInt('0x' + sha256Hex(Buffer.from(id, 'utf8'))) % 10n);
}
export function splitOf(id) { return DEV_BUCKETS.includes(bucketOf(id)) ? 'dev' : 'heldout'; }
export function idListHash(ids) { return sha256Hex([...ids].sort().join('\n')); }
export function computeSplit(rawIds, challengeIds) {
  const sorted = [...rawIds].sort();
  if (new Set(sorted).size !== sorted.length) throw new Error('duplicate identifiers');
  const dev = sorted.filter((i) => splitOf(i) === 'dev');
  const heldout = sorted.filter((i) => splitOf(i) === 'heldout');
  const challenge = [...challengeIds].sort();
  return {
    v: 1,
    rule: 'bucket = SHA-256(identifier as UTF-8) interpreted as a big-endian 256-bit integer, mod 10; buckets 0, 1, 2 are dev, 3 to 9 are held-out; identifier = file name stem; challenge = the 60 challenging images, excluded from every gate',
    idListHashRule: 'SHA-256 of the identifiers sorted by code unit order and joined by "\\n" (no trailing newline)',
    rawIdListSha256: idListHash(sorted),
    challengeIdListSha256: idListHash(challenge),
    counts: { raw: sorted.length, dev: dev.length, heldout: heldout.length, challenge: challenge.length },
    dev, heldout, challenge,
  };
}
