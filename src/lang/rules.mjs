// LITE rule parser (design 11.1): text -> EditPlan, or an honest refusal. This is image processing with fixed rules. It is not AI and it learns nothing.
// Steps: normalise, split into clauses, match exact lexicon phrases (longest first), then read the degree word, a numeric amount and a target from
// what is left. A clause that does not match is never guessed: it is reported as unsupported, or, for a bare axis word such as "contrast", the user is asked.
import { normaliseText, validateEditPlan, REGION_INTENTS } from '../core/schema.mjs';
import { LEXICON, DEGREE_BIT, DEGREE_LOT, STOPWORDS, GLOBAL_WORDS, WATER_WORDS, AMBIGUOUS, REFUSAL_CLASSES, EXAMPLES, DEFAULT_SUGGESTIONS, INTENT_LABEL } from './lexicon.mjs';
export const MAX_INPUT_CHARS = 300;
const MAX_OPS = 6;
const SPLITTERS = new Set(['and', 'but', 'then', 'also', 'plus', 'while']);
// Entries sorted by number of words (longest first); ties keep table order, so the result does not depend on engine sort stability.
const ENTRIES = LEXICON.map(([phrase, intent], i) => ({ words: phrase.split(' '), intent, i })).sort((a, b) => b.words.length - a.words.length || a.i - b.i);
const DEGREES = [
  ...DEGREE_BIT.map((p) => ({ words: p.split(' '), value: 'bit' })),
  ...DEGREE_LOT.map((p) => ({ words: p.split(' '), value: 'lot' })),
].sort((a, b) => b.words.length - a.words.length);
export function normalisePhrase(text) {
  return normaliseText(text).toLowerCase()
    .replace(/[\u2019\u2018`]/g, "'")
    .replace(/(\d)\.(\d)/g, '$1\u0001$2')
    .replace(/[.;!?]+/g, ',')
    .replace(/-/g, ' ')
    .replace(/[^\p{L}\p{N}\s,%'\u0001]/gu, ' ')
    .replace(/\u0001/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
}
export function splitClauses(norm) {
  const out = [];
  for (const part of norm.split(',')) {
    let cur = [];
    for (const w of part.split(' ').filter(Boolean)) {
      if (SPLITTERS.has(w)) { if (cur.length) out.push(cur); cur = []; } else cur.push(w);
    }
    if (cur.length) out.push(cur);
  }
  return out;
}
function matchAt(tokens, i, list) {
  for (const e of list) {
    if (i + e.words.length > tokens.length) continue;
    let ok = true;
    for (let k = 0; k < e.words.length; k++) if (tokens[i + k] !== e.words[k]) { ok = false; break; }
    if (ok) return e;
  }
  return null;
}
const truncate = (s, n) => (s.length <= n ? s : s.slice(0, n - 3) + '...');
// Reads a numeric amount ("30%", "30 percent", "0.4") out of the unmatched tokens. Returns {value|null, rest, bad}.
function takeNumber(tokens) {
  const rest = [];
  let value = null, bad = false;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    let m = /^(\d+(?:\.\d+)?)%$/.exec(t);
    if (m) { const v = Number(m[1]) / 100; if (v > 1) bad = true; else value = v; continue; }
    m = /^(\d+(?:\.\d+)?)$/.exec(t);
    if (m && (tokens[i + 1] === 'percent' || tokens[i + 1] === '%')) { const v = Number(m[1]) / 100; if (v > 1) bad = true; else value = v; i++; continue; }
    if (m && /^0?\.\d+$|^[01]$/.test(t) && Number(t) <= 1) { value = Number(t); continue; }
    rest.push(t);
  }
  return { value, rest, bad };
}
function takeDegree(tokens) {
  const rest = [];
  let degree = null;
  for (let i = 0; i < tokens.length;) {
    const d = matchAt(tokens, i, DEGREES);
    if (d) { degree = degree || d.value; i += d.words.length; } else rest.push(tokens[i++]);
  }
  return { degree, rest };
}
// Suggestions: the supported example phrases that share the most words with the clause (at least two are always returned).
export function suggestFor(words) {
  const set = new Set(words);
  const scored = EXAMPLES.map((e, i) => ({ e, i, s: e.words.filter((w) => set.has(w)).length })).sort((a, b) => b.s - a.s || a.i - b.i);
  const out = scored.filter((x) => x.s > 0).slice(0, 3).map((x) => x.e.text);
  for (const d of DEFAULT_SUGGESTIONS) { if (out.length >= 3) break; if (!out.includes(d)) out.push(d); }
  return out;
}
function refusalFor(tokens) {
  const joined = ' ' + tokens.join(' ') + ' ';
  for (const c of REFUSAL_CLASSES) {
    for (const w of c.words) if (joined.includes(' ' + w + ' ')) return c;
  }
  return null;
}
// ctx.maskLabels: names of masks the user has made (a clause may name one as its target). Returns {ok:true, plan, suggestions, notes} or {ok:false, code, message}.
export function parseRequest(text, ctx = {}) {
  const raw = typeof text === 'string' ? text : '';
  if (!normaliseText(raw)) return { ok: false, code: 'E_EMPTY', message: 'Type a request, for example "less green".' };
  if (raw.length > MAX_INPUT_CHARS) return { ok: false, code: 'E_TOO_LONG', message: `Requests can be at most ${MAX_INPUT_CHARS} characters.` };
  const maskLabels = (ctx.maskLabels || []).map((l) => normalisePhrase(l)).filter(Boolean);
  const clauses = splitClauses(normalisePhrase(raw));
  const ops = [];
  const unsupported = [];
  const notes = [];
  let suggestions = [];
  let clarify = null;
  const refuse = (clause, reason, words) => {
    if (unsupported.length < MAX_OPS) unsupported.push({ clause: truncate(clause.join(' '), 80), reason: truncate(reason, 120) });
    for (const s of suggestFor(words)) if (!suggestions.includes(s)) suggestions.push(s);
  };
  for (const tokens0 of clauses) {
    const tokens = tokens0.filter((t) => t !== 'the' && t !== 'a' && t !== 'an');
    // 1. exact lexicon hits, longest first, left to right
    const hits = [];
    const used = new Array(tokens.length).fill(false);
    for (let i = 0; i < tokens.length;) {
      const e = matchAt(tokens, i, ENTRIES);
      if (e) { hits.push(e.intent); for (let k = 0; k < e.words.length; k++) used[i + k] = true; i += e.words.length; } else i++;
    }
    // articles are dropped, so "a bit" and "a lot" are read as "bit" and "lot" below
    const left0 = tokens.filter((_, i) => !used[i]);
    const num = takeNumber(left0);
    const deg = takeDegree(num.rest);
    const left = deg.rest.filter((t) => !STOPWORDS.has(t));
    if (num.bad) { refuse(tokens0, 'amounts are 0 to 100 percent', tokens); continue; }
    if (!hits.length) {
      const amb = left.find((t) => AMBIGUOUS[t]);
      if (amb) {
        if (!clarify) {
          const opts = AMBIGUOUS[amb].slice(0, 3).map((id) => ({ label: INTENT_LABEL[id], intent: id }));
          clarify = { question: truncate(`What should change about the ${amb}?`, 120), options: opts };
        } else refuse(tokens0, 'one question at a time: ask about this part again afterwards', tokens);
        continue;
      }
      const cls = refusalFor(tokens);
      if (cls) { refuse(tokens0, cls.reason, tokens); continue; }
      refuse(tokens0, 'cannot do that in Lite: it is not one of the fixed phrases this level understands.', tokens);
      continue;
    }
    // 2. target
    let target = 'global';
    let targetPhrase = left.filter((t) => !GLOBAL_WORDS.has(t)).join(' ');
    let targetOk = true;
    if (targetPhrase) {
      if (WATER_WORDS.has(targetPhrase)) target = { region: 'water' };
      else {
        const label = maskLabels.find((l) => l === targetPhrase);
        if (label) target = { region: label };
        else {
          targetOk = false;
          const cls = refusalFor(tokens);
          refuse(tokens0, cls ? cls.reason : `no mask is named "${targetPhrase}". Draw a mask, name it, and ask again.`, tokens);
        }
      }
    }
    if (!targetOk) continue;
    const amount = num.value !== null ? num.value : deg.degree || 'normal';
    for (const intent of hits) {
      if (ops.length >= MAX_OPS) { refuse(tokens0, 'at most 6 changes in one request', tokens); break; }
      if (target !== 'global' && !REGION_INTENTS.includes(intent) && intent !== 'clearer_water') {
        refuse(tokens0, `${INTENT_LABEL[intent].toLowerCase()} applies to the whole photo, not to a region.`, tokens);
        continue;
      }
      ops.push({ intent, amount, target: intent === 'clearer_water' ? 'global' : target });
    }
  }
  if (clarify) notes.push('Nothing is applied until you choose.');
  // "less dehaze"-style conflicts and duplicate ops are left as they are: the amounts add, as repeated phrases do (design 7.3)
  const plan = { v: 1, ops, clarify, unsupported };
  const v = validateEditPlan(plan);
  if (!v.ok) return { ok: false, code: 'E_PLAN', message: 'That request could not be turned into a valid plan.', errors: v.errors, plan };
  if (unsupported.length && suggestions.length < 2) for (const d of DEFAULT_SUGGESTIONS) if (!suggestions.includes(d)) suggestions.push(d);
  return { ok: true, plan: v.value, suggestions: suggestions.slice(0, 4), notes };
}
