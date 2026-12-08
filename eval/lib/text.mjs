// Text helpers for the exemplar / request disjointness rule (eval-plan 5.1).
export function normaliseText(s) {
  return String(s).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}
export function levenshtein(a, b) {
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
// Distance divided by the length of the longer string, on normalised text.
export function normalisedDistance(a, b) {
  const x = normaliseText(a), y = normaliseText(b);
  const len = Math.max(x.length, y.length);
  return len === 0 ? 0 : levenshtein(x, y) / len;
}
