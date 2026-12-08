// Edit-state schema (design 8.1 and 8.3): definitions, defaults, validation, clamping, comparison.
// This module is the one place that knows parameter ranges. The sliders in the UI are generated from PARAMS.
// Validation of external data rejects (never clamps); clampState is only for the UI's own slider input.
import { UweError } from './errors.mjs';

export const SCHEMA_VERSION = 1;

// Pipeline constants (design 7). Frozen here so evaluation records can hash them.
export const PIPELINE_CONSTANTS = Object.freeze({
  dehazeOmega: 0.9,
  dehazePatch: 15,
  dehazeMinTransmission: 0.25,
  trimLow: 0.05,
  trimHigh: 0.95,
  redRecoveryNegativeGain: 0.5,
  tempLabShift: 20, // Lab b units at full temperature, at mid grey
  tintLabShift: 20, // Lab a units at full tint, at mid grey
  contrastStrength: 1,
  saturationChromaProtect: 12, // chroma below this is progressively protected
});

// One row per slider. `path` is the location inside the EditState.
export const PARAMS = Object.freeze([
  { id: 'red_recovery', group: 'cast', label: 'Red recovery', path: ['global', 'red_recovery'], min: -1, max: 1, step: 0.01, def: 0, hint: 'Positive restores red that water absorbed. Negative removes red.' },
  { id: 'wb_strength', group: 'cast', label: 'White balance strength', path: ['global', 'white_balance', 'strength'], min: 0, max: 1, step: 0.01, def: 0, hint: 'How far to neutralise the overall colour cast.' },
  { id: 'wb_temp', group: 'cast', label: 'Temperature', path: ['global', 'white_balance', 'temp'], min: -1, max: 1, step: 0.01, def: 0, hint: 'Negative is cooler (bluer), positive is warmer.' },
  { id: 'wb_tint', group: 'cast', label: 'Tint', path: ['global', 'white_balance', 'tint'], min: -1, max: 1, step: 0.01, def: 0, hint: 'Negative is greener, positive is more magenta.' },
  { id: 'levels_strength', group: 'light', label: 'Channel stretch', path: ['global', 'levels', 'strength'], min: 0, max: 1, step: 0.01, def: 0, hint: 'Stretches each colour channel to use its full range.' },
  { id: 'levels_clip_low', group: 'light', label: 'Stretch clip, dark end', path: ['global', 'levels', 'clip_low'], min: 0, max: 0.05, step: 0.001, def: 0, hint: 'Share of the darkest pixels ignored when stretching.' },
  { id: 'levels_clip_high', group: 'light', label: 'Stretch clip, bright end', path: ['global', 'levels', 'clip_high'], min: 0, max: 0.05, step: 0.001, def: 0, hint: 'Share of the brightest pixels ignored when stretching.' },
  { id: 'dehaze', group: 'light', label: 'Dehaze', path: ['global', 'dehaze'], min: 0, max: 1, step: 0.01, def: 0, hint: 'Removes the milky veil of suspended particles.' },
  { id: 'exposure', group: 'light', label: 'Exposure (EV)', path: ['global', 'exposure'], min: -2, max: 2, step: 0.05, def: 0, hint: 'Brightness in stops.' },
  { id: 'contrast', group: 'colour', label: 'Contrast', path: ['global', 'contrast'], min: -1, max: 1, step: 0.01, def: 0, hint: 'Lightness contrast, colour kept.' },
  { id: 'saturation', group: 'colour', label: 'Saturation', path: ['global', 'saturation'], min: -1, max: 1, step: 0.01, def: 0, hint: 'Colour strength. Near-greys and highlights are protected.' },
]);

const PARAM_BY_ID = new Map(PARAMS.map((p) => [p.id, p]));
export const paramById = (id) => PARAM_BY_ID.get(id);

export function identityState() {
  return {
    v: SCHEMA_VERSION,
    global: {
      red_recovery: 0,
      white_balance: { strength: 0, temp: 0, tint: 0 },
      levels: { strength: 0, clip_low: 0, clip_high: 0 },
      dehaze: 0,
      exposure: 0,
      contrast: 0,
      saturation: 0,
      colour_match: null,
    },
    regions: [],
    use_depth: false,
  };
}

export function cloneState(s) { return JSON.parse(JSON.stringify(s)); }

export function getParam(state, id) {
  let o = state;
  for (const k of PARAM_BY_ID.get(id).path) o = o[k];
  return o;
}

// Returns a new state with one parameter set (clamped to its range, rounded to the step grid so repeated edits do not drift).
export function setParam(state, id, value) {
  const p = PARAM_BY_ID.get(id);
  if (!p) throw new UweError('E_SCHEMA', `unknown parameter ${id}`, false);
  let v = Number(value);
  if (!Number.isFinite(v)) v = p.def;
  v = Math.min(p.max, Math.max(p.min, v));
  v = Math.round(v / p.step) * p.step;
  v = Math.min(p.max, Math.max(p.min, Number(v.toFixed(6))));
  const next = cloneState(state);
  let o = next;
  for (let i = 0; i < p.path.length - 1; i++) o = o[p.path[i]];
  o[p.path[p.path.length - 1]] = v;
  return next;
}

export function isIdentity(state) {
  if (state.regions.length || state.use_depth || state.global.colour_match) return false;
  return PARAMS.every((p) => getParam(state, p.id) === p.def);
}

export function statesEqual(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// ---- validation (design 8.3) ----
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const num = (x) => typeof x === 'number' && Number.isFinite(x);

function checkKeys(obj, allowed, path, errors) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) errors.push({ path: `${path}.${k}`, rule: 'unknown-key', message: `unknown key ${k}` });
  for (const k of allowed) if (!(k in obj)) errors.push({ path: `${path}.${k}`, rule: 'missing-key', message: `missing key ${k}` });
}
function checkRange(v, min, max, path, errors) {
  if (!num(v)) errors.push({ path, rule: 'not-a-number', message: 'must be a finite number' });
  else if (v < min || v > max) errors.push({ path, rule: 'range', message: `must be between ${min} and ${max}` });
}

const REGION_OPS = { exposure: [-2, 2], contrast: [-1, 1], saturation: [-1, 1], temp: [-1, 1], tint: [-1, 1], red_recovery: [-1, 1] };

// Returns {ok:true, value} or {ok:false, errors:[{path, rule, message}]}. Never throws on bad input. Does not mutate or clamp.
export function validateEditState(x) {
  const errors = [];
  try {
    if (!isObj(x)) return { ok: false, errors: [{ path: '$', rule: 'type', message: 'must be an object' }] };
    checkKeys(x, ['v', 'global', 'regions', 'use_depth'], '$', errors);
    if (x.v !== SCHEMA_VERSION) errors.push({ path: '$.v', rule: 'version', message: `must be ${SCHEMA_VERSION}` });
    if (typeof x.use_depth !== 'boolean') errors.push({ path: '$.use_depth', rule: 'type', message: 'must be a boolean' });
    const g = x.global;
    if (!isObj(g)) errors.push({ path: '$.global', rule: 'type', message: 'must be an object' });
    else {
      checkKeys(g, ['red_recovery', 'white_balance', 'levels', 'dehaze', 'exposure', 'contrast', 'saturation', 'colour_match'], '$.global', errors);
      checkRange(g.red_recovery, -1, 1, '$.global.red_recovery', errors);
      checkRange(g.dehaze, 0, 1, '$.global.dehaze', errors);
      checkRange(g.exposure, -2, 2, '$.global.exposure', errors);
      checkRange(g.contrast, -1, 1, '$.global.contrast', errors);
      checkRange(g.saturation, -1, 1, '$.global.saturation', errors);
      if (!isObj(g.white_balance)) errors.push({ path: '$.global.white_balance', rule: 'type', message: 'must be an object' });
      else {
        checkKeys(g.white_balance, ['strength', 'temp', 'tint'], '$.global.white_balance', errors);
        checkRange(g.white_balance.strength, 0, 1, '$.global.white_balance.strength', errors);
        checkRange(g.white_balance.temp, -1, 1, '$.global.white_balance.temp', errors);
        checkRange(g.white_balance.tint, -1, 1, '$.global.white_balance.tint', errors);
      }
      if (!isObj(g.levels)) errors.push({ path: '$.global.levels', rule: 'type', message: 'must be an object' });
      else {
        checkKeys(g.levels, ['strength', 'clip_low', 'clip_high'], '$.global.levels', errors);
        checkRange(g.levels.strength, 0, 1, '$.global.levels.strength', errors);
        checkRange(g.levels.clip_low, 0, 0.05, '$.global.levels.clip_low', errors);
        checkRange(g.levels.clip_high, 0, 0.05, '$.global.levels.clip_high', errors);
      }
      const cm = g.colour_match;
      if (cm !== null) {
        if (!isObj(cm)) errors.push({ path: '$.global.colour_match', rule: 'type', message: 'must be null or an object' });
        else {
          checkKeys(cm, ['strength', 'lab_scale', 'lab_shift'], '$.global.colour_match', errors);
          checkRange(cm.strength, 0, 1, '$.global.colour_match.strength', errors);
          if (!Array.isArray(cm.lab_scale) || cm.lab_scale.length !== 3) errors.push({ path: '$.global.colour_match.lab_scale', rule: 'type', message: 'must be 3 numbers' });
          else cm.lab_scale.forEach((v, i) => checkRange(v, 0.5, 2, `$.global.colour_match.lab_scale[${i}]`, errors));
          const sh = [[-50, 50], [-60, 60], [-60, 60]];
          if (!Array.isArray(cm.lab_shift) || cm.lab_shift.length !== 3) errors.push({ path: '$.global.colour_match.lab_shift', rule: 'type', message: 'must be 3 numbers' });
          else cm.lab_shift.forEach((v, i) => checkRange(v, sh[i][0], sh[i][1], `$.global.colour_match.lab_shift[${i}]`, errors));
        }
      }
    }
    if (!Array.isArray(x.regions)) errors.push({ path: '$.regions', rule: 'type', message: 'must be an array' });
    else {
      if (x.regions.length > 8) errors.push({ path: '$.regions', rule: 'length', message: 'at most 8 regions' });
      x.regions.slice(0, 8).forEach((r, i) => {
        const p = `$.regions[${i}]`;
        if (!isObj(r)) { errors.push({ path: p, rule: 'type', message: 'must be an object' }); return; }
        checkKeys(r, ['mask', 'feather', 'ops'], p, errors);
        if (typeof r.mask !== 'string' || !/^[a-z0-9-]{1,32}$/.test(r.mask)) errors.push({ path: p + '.mask', rule: 'format', message: 'must match [a-z0-9-]{1,32}' });
        checkRange(r.feather, 0, 64, p + '.feather', errors);
        if (!isObj(r.ops)) errors.push({ path: p + '.ops', rule: 'type', message: 'must be an object' });
        else for (const [k, v] of Object.entries(r.ops)) {
          if (!REGION_OPS[k]) errors.push({ path: `${p}.ops.${k}`, rule: 'unknown-key', message: `unknown region op ${k}` });
          else checkRange(v, REGION_OPS[k][0], REGION_OPS[k][1], `${p}.ops.${k}`, errors);
        }
      });
    }
  } catch (e) {
    return { ok: false, errors: [{ path: '$', rule: 'internal', message: 'could not be checked' }] };
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: x };
}

// Used right before rendering (defence in depth): throws on programmer error.
export function assertValid(state) {
  const r = validateEditState(state);
  if (!r.ok) throw new UweError('E_SCHEMA', `invalid edit state: ${r.errors[0].path} ${r.errors[0].message}`, false);
  return state;
}

// ---- text normalisation, edit plans and looks (design 8.2, 8.3, 9.3; M4 to M6) ----
// NFKC, control characters stripped, whitespace collapsed (design 8.3). Returns a string; non-strings become ''.
export function normaliseText(s) {
  if (typeof s !== 'string') return '';
  return s.normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
}
export const REGION_OP_RANGES = Object.freeze({ ...REGION_OPS });
export const REGION_OP_IDS = Object.freeze(Object.keys(REGION_OPS));
export const MAX_REGIONS = 8;
export const MAX_FEATHER = 64;
// Closed intent catalogue (design 8.2): 22 ids. The table that gives each its parameter path is lang/plan.mjs (design 7.3).
export const INTENTS = Object.freeze([
  'saturation_up', 'saturation_down', 'contrast_up', 'contrast_down', 'brighter', 'darker', 'warmer', 'cooler', 'less_green', 'less_magenta', 'more_red', 'less_red',
  'dehaze_up', 'dehaze_down', 'clearer_water', 'auto_correct', 'reset_all', 'undo', 'redo', 'show_original', 'match_reference_prompt', 'propose_removal',
]);
// Intents that have a region form (design 8.2).
export const REGION_INTENTS = Object.freeze(['brighter', 'darker', 'contrast_up', 'contrast_down', 'saturation_up', 'saturation_down', 'warmer', 'cooler', 'less_green', 'less_magenta', 'more_red', 'less_red']);
const REGION_PHRASE = /^[\p{L}\p{N} \-]{1,40}$/u;
export const AMOUNT_WORDS = Object.freeze(['bit', 'normal', 'lot']);
// Validates an EditPlan. Returns {ok:true, value} (text fields normalised) or {ok:false, errors}. Never throws; never clamps.
export function validateEditPlan(x, { maxBytes = 0 } = {}) {
  const errors = [];
  const add = (path, rule, message) => errors.push({ path, rule, message });
  try {
    if (!isObj(x)) return { ok: false, errors: [{ path: '$', rule: 'type', message: 'must be an object' }] };
    if (maxBytes && JSON.stringify(x).length > maxBytes) add('$', 'size', `must be at most ${maxBytes} bytes`);
    checkKeys(x, ['v', 'ops', 'clarify', 'unsupported'], '$', errors);
    if (x.v !== SCHEMA_VERSION) add('$.v', 'version', `must be ${SCHEMA_VERSION}`);
    const value = { v: x.v, ops: [], clarify: null, unsupported: [] };
    if (!Array.isArray(x.ops)) add('$.ops', 'type', 'must be an array');
    else {
      if (x.ops.length > 6) add('$.ops', 'length', 'at most 6 operations');
      x.ops.slice(0, 6).forEach((o, i) => {
        const p = `$.ops[${i}]`;
        if (!isObj(o)) { add(p, 'type', 'must be an object'); return; }
        for (const k of Object.keys(o)) if (!['intent', 'amount', 'target'].includes(k)) add(`${p}.${k}`, 'unknown-key', `unknown key ${k}`);
        if (!INTENTS.includes(o.intent)) add(p + '.intent', 'unknown-intent', 'not in the intent catalogue');
        const a = o.amount;
        if (!(AMOUNT_WORDS.includes(a) || (num(a) && a >= 0 && a <= 1))) add(p + '.amount', 'range', 'must be bit, normal, lot or a number from 0 to 1');
        let target = o.target;
        if (target !== 'global') {
          if (!isObj(target) || Object.keys(target).length !== 1 || typeof target.region !== 'string') add(p + '.target', 'type', 'must be "global" or {region}');
          else {
            const phrase = normaliseText(target.region);
            if (!REGION_PHRASE.test(phrase)) add(p + '.target.region', 'format', 'region phrase must be 1 to 40 letters, digits, spaces or hyphens');
            else if (!REGION_INTENTS.includes(o.intent) && o.intent !== 'clearer_water') add(p + '.target', 'region-not-allowed', 'this intent has no region form');
            else target = { region: phrase };
          }
        }
        value.ops.push({ intent: o.intent, amount: a, target });
      });
    }
    if (x.clarify !== null) {
      const c = x.clarify;
      if (!isObj(c)) add('$.clarify', 'type', 'must be null or an object');
      else {
        for (const k of Object.keys(c)) if (!['question', 'options'].includes(k)) add(`$.clarify.${k}`, 'unknown-key', `unknown key ${k}`);
        const q = normaliseText(c.question);
        if (q.length < 1 || q.length > 120) add('$.clarify.question', 'length', 'must be 1 to 120 characters');
        if (!Array.isArray(c.options) || c.options.length < 2 || c.options.length > 3) add('$.clarify.options', 'length', 'must be 2 or 3 options');
        else c.options.forEach((o, i) => {
          const p = `$.clarify.options[${i}]`;
          if (!isObj(o)) { add(p, 'type', 'must be an object'); return; }
          for (const k of Object.keys(o)) if (!['label', 'intent'].includes(k)) add(`${p}.${k}`, 'unknown-key', `unknown key ${k}`);
          const l = normaliseText(o.label);
          if (l.length < 1 || l.length > 40) add(p + '.label', 'length', 'must be 1 to 40 characters');
          if (!INTENTS.includes(o.intent)) add(p + '.intent', 'unknown-intent', 'not in the intent catalogue');
        });
        if (!errors.length) value.clarify = { question: q, options: c.options.map((o) => ({ label: normaliseText(o.label), intent: o.intent })) };
      }
    }
    if (!Array.isArray(x.unsupported)) add('$.unsupported', 'type', 'must be an array');
    else {
      if (x.unsupported.length > 6) add('$.unsupported', 'length', 'at most 6 entries');
      x.unsupported.slice(0, 6).forEach((u, i) => {
        const p = `$.unsupported[${i}]`;
        if (!isObj(u)) { add(p, 'type', 'must be an object'); return; }
        for (const k of Object.keys(u)) if (!['clause', 'reason'].includes(k)) add(`${p}.${k}`, 'unknown-key', `unknown key ${k}`);
        const cl = normaliseText(u.clause);
        const re = normaliseText(u.reason);
        if (cl.length < 1 || cl.length > 80) add(p + '.clause', 'length', 'must be 1 to 80 characters');
        if (re.length < 1 || re.length > 120) add(p + '.reason', 'length', 'must be 1 to 120 characters');
        value.unsupported.push({ clause: cl, reason: re });
      });
    }
    return errors.length ? { ok: false, errors } : { ok: true, value };
  } catch (e) {
    return { ok: false, errors: [{ path: '$', rule: 'internal', message: 'could not be checked' }] };
  }
}
export const LOOK_MAX_BYTES = 64 * 1024;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;
// Validates a parsed look object (design 9.3). Rejects, never clamps. Returns {ok, value} or {ok:false, errors}.
export function validateLook(x) {
  const errors = [];
  const add = (path, rule, message) => errors.push({ path, rule, message });
  try {
    if (!isObj(x)) return { ok: false, errors: [{ path: '$', rule: 'type', message: 'must be an object' }] };
    checkKeys(x, ['format', 'v', 'name', 'created', 'mode', 'state', 'target'], '$', errors);
    if (x.format !== 'uwlook') add('$.format', 'format', 'must be "uwlook"');
    if (x.v !== 1) add('$.v', 'version', 'must be 1');
    const name = normaliseText(x.name);
    if (name.length < 1 || name.length > 60) add('$.name', 'length', 'must be 1 to 60 characters');
    if (typeof x.created !== 'string' || !ISO_DATE.test(x.created) || Number.isNaN(Date.parse(x.created))) add('$.created', 'format', 'must be an ISO date');
    if (x.mode !== 'absolute' && x.mode !== 'adaptive') add('$.mode', 'enum', 'must be "absolute" or "adaptive"');
    const sv = validateEditState(x.state);
    if (!sv.ok) for (const e of sv.errors) errors.push({ ...e, path: e.path.replace('$', '$.state') });
    else {
      if (x.state.regions.length) add('$.state.regions', 'not-allowed', 'looks do not store regions or masks');
      if (x.state.use_depth) add('$.state.use_depth', 'not-allowed', 'depth is not available at this level');
      if (x.mode === 'adaptive' && x.state.global.colour_match) add('$.state.global.colour_match', 'not-allowed', 'adaptive looks do not store a colour match');
    }
    const t = x.target;
    if (t !== null) {
      if (!isObj(t)) add('$.target', 'type', 'must be null or an object');
      else {
        checkKeys(t, ['lab_mean', 'lab_std', 'cast_hue', 'attenuation'], '$.target', errors);
        const triple = (v, key, ranges) => {
          if (!Array.isArray(v) || v.length !== 3) add(`$.target.${key}`, 'type', 'must be 3 numbers');
          else v.forEach((n, i) => checkRange(n, ranges[i][0], ranges[i][1], `$.target.${key}[${i}]`, errors));
        };
        triple(t.lab_mean, 'lab_mean', [[0, 100], [-128, 128], [-128, 128]]);
        triple(t.lab_std, 'lab_std', [[0, 100], [0, 128], [0, 128]]);
        checkRange(t.cast_hue, 0, 360, '$.target.cast_hue', errors);
        if (!isObj(t.attenuation)) add('$.target.attenuation', 'type', 'must be an object');
        else {
          checkKeys(t.attenuation, ['rg', 'bg'], '$.target.attenuation', errors);
          checkRange(t.attenuation.rg, 0, 10, '$.target.attenuation.rg', errors);
          checkRange(t.attenuation.bg, 0, 10, '$.target.attenuation.bg', errors);
        }
      }
    }
    if (x.mode === 'adaptive' && t === null) add('$.target', 'required', 'adaptive looks need target statistics');
    return errors.length ? { ok: false, errors } : { ok: true, value: { ...x, name } };
  } catch (e) {
    return { ok: false, errors: [{ path: '$', rule: 'internal', message: 'could not be checked' }] };
  }
}
// Reads look file text: size, JSON, then validateLook. Returns {ok, value} or {ok:false, errors} (design 17: E_LOOK, first 3 rule paths shown).
export function parseLookText(text) {
  if (typeof text !== 'string') return { ok: false, errors: [{ path: '$', rule: 'type', message: 'not text' }] };
  if (text.length > LOOK_MAX_BYTES || new TextEncoder().encode(text).length > LOOK_MAX_BYTES) return { ok: false, errors: [{ path: '$', rule: 'size', message: 'larger than 64 KB' }] };
  let obj;
  try { obj = JSON.parse(text); } catch (e) { return { ok: false, errors: [{ path: '$', rule: 'json', message: 'not valid JSON' }] }; }
  return validateLook(obj);
}
export function lookErrorMessage(errors) {
  const first = errors.slice(0, 3).map((e) => `${e.path} ${e.message}`).join('; ');
  return `This look file was not applied: ${first}.`;
}
