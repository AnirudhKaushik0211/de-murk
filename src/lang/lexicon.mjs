// Word lists for the rule phrase box (design 11.1). This is a fixed lexicon: a clause maps to an intent only on an exact phrase hit. There is no model,
// no fuzzy matching and no learning, so every result can be explained by pointing at the phrase that matched.
import { INTENTS } from '../core/schema.mjs';
export { INTENTS };
// Button labels and one-line meanings of the 22 intents (used in plan chips and clarification buttons).
export const INTENT_LABEL = Object.freeze({
  saturation_up: 'More saturation', saturation_down: 'Less saturation', contrast_up: 'More contrast', contrast_down: 'Less contrast',
  brighter: 'Brighter', darker: 'Darker', warmer: 'Warmer', cooler: 'Cooler', less_green: 'Less green', less_magenta: 'Less magenta (more green)',
  more_red: 'More red', less_red: 'Less red', dehaze_up: 'Less haze', dehaze_down: 'Less dehaze', clearer_water: 'Clearer water',
  auto_correct: 'Auto-correct', reset_all: 'Reset all', undo: 'Undo', redo: 'Redo', show_original: 'Show original',
  match_reference_prompt: 'Match a reference photo', propose_removal: 'Remove an object',
});
// Degree words (design 7.3 and 11.1). Multi-word entries are matched first.
export const DEGREE_BIT = Object.freeze(['a little bit', 'a bit', 'a little', 'a touch', 'a tad', 'a smidge', 'slightly', 'somewhat', 'subtly', 'barely', 'bit', 'little', 'touch', 'tad']);
export const DEGREE_LOT = Object.freeze(['a whole lot', 'a lot', 'a great deal', 'much', 'way', 'very', 'really', 'strongly', 'heavily', 'hugely', 'extremely', 'significantly', 'far', 'lots', 'lot']);
// Words that carry no edit meaning and are dropped before matching.
export const STOPWORDS = new Set(['the', 'a', 'an', 'it', 'its', 'this', 'that', 'these', 'those', 'make', 'making', 'get', 'give', 'let', 'lets', 'me', 'my', 'i', 'id', 'want', 'wanna', 'would', 'could', 'can', 'you', 'please', 'pls', 'thanks', 'thank', 'just', 'maybe', 'now', 'so', 'to', 'be', 'is', 'are', 'was', 'look', 'looks', 'looking', 'seem', 'seems', 'like', 'too', 'of', 'on', 'in', 'for', 'at', 'by', 'with', 'than', 'bit']);
export const GLOBAL_WORDS = new Set(['photo', 'photos', 'picture', 'pictures', 'image', 'images', 'shot', 'whole', 'everything', 'overall', 'all', 'entire', 'scene', 'frame', 'global', 'globally']);
// Words that name the water region (design 11.4). "background" is read as the water in an underwater photo.
export const WATER_WORDS = new Set(['water', 'sea', 'ocean', 'background', 'background water', 'blue water', 'the water']);
// Each entry: [phrase, intent]. Phrases are lower case, single spaced, punctuation-free. Longest phrase wins at each position.
const L = (intent, ...phrases) => phrases.map((p) => [p, intent]);
export const LEXICON = Object.freeze([
  ...L('saturation_up', 'more saturated', 'more saturation', 'saturate', 'saturate more', 'increase saturation', 'boost saturation', 'raise saturation', 'saturation up', 'more vivid', 'vivid', 'more vibrant', 'vibrant', 'more colourful', 'more colorful', 'colourful', 'colorful', 'more colour', 'more color', 'boost colour', 'boost color', 'richer colours', 'richer colors', 'punchier colours', 'punchier colors'),
  ...L('saturation_down', 'less saturated', 'less saturation', 'desaturate', 'decrease saturation', 'reduce saturation', 'lower saturation', 'saturation down', 'less vivid', 'less vibrant', 'less colourful', 'less colorful', 'less colour', 'less color', 'more muted', 'muted', 'tone down colours', 'tone down colors', 'tone down saturation', 'too colourful', 'too colorful', 'too saturated', 'oversaturated'),
  ...L('contrast_up', 'more contrast', 'increase contrast', 'boost contrast', 'raise contrast', 'add contrast', 'higher contrast', 'contrast up', 'punchier', 'contrastier', 'more punch', 'more pop', 'too flat', 'flat'),
  ...L('contrast_down', 'less contrast', 'reduce contrast', 'decrease contrast', 'lower contrast', 'contrast down', 'softer', 'flatter', 'too contrasty', 'too much contrast', 'less punchy'),
  ...L('brighter', 'brighter', 'brighten', 'lighter', 'lighten', 'more exposure', 'increase exposure', 'raise exposure', 'exposure up', 'more light', 'less dark', 'too dark', 'darkish', 'dark', 'underexposed', 'increase brightness', 'more brightness', 'brightness up'),
  ...L('darker', 'darker', 'darken', 'dimmer', 'dim', 'less exposure', 'reduce exposure', 'decrease exposure', 'exposure down', 'too bright', 'too light', 'overexposed', 'less bright', 'less light', 'decrease brightness', 'less brightness', 'brightness down', 'reduce brightness'),
  ...L('warmer', 'warmer', 'warm', 'warm up', 'more warm', 'more warmth', 'less cold', 'less cool', 'too cold', 'too cool', 'less blue', 'too blue', 'less cyan', 'more orange', 'more yellow', 'temperature up'),
  ...L('cooler', 'cooler', 'cool', 'cool down', 'colder', 'more cool', 'less warm', 'too warm', 'too orange', 'too yellow', 'less orange', 'less yellow', 'more blue', 'bluer', 'temperature down'),
  ...L('less_green', 'less green', 'too green', 'remove green', 'reduce green', 'decrease green', 'minus green', 'less greenish', 'greenish', 'green cast', 'remove green cast', 'more magenta', 'more pink', 'pinker', 'more purple', 'tint towards magenta'),
  ...L('less_magenta', 'less magenta', 'too magenta', 'less pink', 'too pink', 'less purple', 'too purple', 'remove magenta', 'reduce magenta', 'remove pink', 'more green', 'greener', 'add green', 'tint towards green'),
  ...L('more_red', 'more red', 'more reds', 'redder', 'red', 'reds', 'bring back red', 'bring back reds', 'restore red', 'restore reds', 'recover red', 'recover reds', 'boost red', 'boost reds', 'increase red', 'add red', 'red recovery', 'missing red'),
  ...L('less_red', 'less red', 'less reds', 'too red', 'reduce red', 'reduce reds', 'decrease red', 'remove red', 'less reddish', 'fewer reds'),
  ...L('dehaze_up', 'dehaze', 'less haze', 'remove haze', 'reduce haze', 'less hazy', 'too hazy', 'hazy', 'less murky', 'too murky', 'murky', 'less foggy', 'foggy', 'less milky', 'milky', 'less cloudy', 'cloudy', 'more clarity', 'more clear', 'clearer', 'clear up', 'remove murk', 'remove fog', 'haze'),
  ...L('dehaze_down', 'less dehaze', 'reduce dehaze', 'decrease dehaze', 'lower dehaze', 'undo dehaze', 'dehaze down', 'less dehazing', 'too much dehaze'),
  ...L('clearer_water', 'clearer water', 'clear water', 'clear the water', 'cleaner water', 'less murky water', 'less hazy water', 'clearer sea', 'water clearer', 'water clear'),
  ...L('auto_correct', 'auto', 'auto correct', 'autocorrect', 'auto fix', 'auto enhance', 'auto colour', 'auto color', 'fix', 'fix colours', 'fix colors', 'fix colour', 'fix color', 'correct colours', 'correct colors', 'colour correct', 'color correct', 'correct', 'enhance', 'do it for me', 'sort it out', 'one click', 'one click fix'),
  ...L('reset_all', 'reset', 'reset all', 'reset everything', 'start over', 'start again', 'clear all edits', 'clear edits', 'remove all edits', 'undo everything', 'back to original', 'revert', 'revert all'),
  ...L('undo', 'undo', 'undo last', 'undo that', 'go back', 'step back', 'take that back', 'undo last change'),
  ...L('redo', 'redo', 'redo that', 'redo last', 'go forward', 'step forward'),
  ...L('show_original', 'show original', 'show me original', 'show the original', 'original', 'show before', 'before', 'show me the original', 'compare to original', 'view original'),
  ...L('match_reference_prompt', 'match reference', 'match a reference', 'match reference photo', 'match reference image', 'match another photo', 'match colours of another photo', 'match colors of another photo', 'use a reference', 'use reference', 'copy colours from another photo', 'copy colors from another photo', 'match colour', 'match color', 'match colours', 'match colors', 'reference match'),
]);
// Words that name a direction-less axis. A clause with only such a word is not guessed: the user is asked (design 5, "clarification prompts").
export const AMBIGUOUS = Object.freeze({
  contrast: ['contrast_up', 'contrast_down'],
  saturation: ['saturation_up', 'saturation_down'],
  colour: ['saturation_up', 'saturation_down'], color: ['saturation_up', 'saturation_down'], colours: ['saturation_up', 'saturation_down'], colors: ['saturation_up', 'saturation_down'],
  brightness: ['brighter', 'darker'], exposure: ['brighter', 'darker'], light: ['brighter', 'darker'], lighting: ['brighter', 'darker'],
  temperature: ['warmer', 'cooler'], warmth: ['warmer', 'cooler'],
  green: ['less_green', 'less_magenta'], magenta: ['less_magenta', 'less_green'], tint: ['less_green', 'less_magenta'],
  blue: ['warmer', 'cooler'],
  better: ['auto_correct', 'brighter', 'contrast_up'], improve: ['auto_correct', 'brighter', 'contrast_up'], nicer: ['auto_correct', 'brighter', 'contrast_up'], pretty: ['auto_correct', 'saturation_up', 'contrast_up'],
  'dehazing': ['dehaze_up', 'dehaze_down'],
});
// Requests the closed edit set cannot do, grouped by the reason that is shown. Matched on single words or word pairs of a clause that has no lexicon hit.
export const REFUSAL_CLASSES = Object.freeze([
  { id: 'remove', words: ['remove', 'erase', 'delete', 'eliminate', 'inpaint', 'clone', 'crop out', 'cut out', 'take out', 'get rid of', 'hide'], reason: 'cannot do that in Lite: removing or hiding objects needs a generative tool that this level does not have.' },
  { id: 'add', words: ['add', 'insert', 'draw', 'paint', 'generate', 'create', 'put', 'place', 'replace', 'swap', 'fill'], reason: 'cannot do that in Lite: adding or replacing things in a photo is outside the fixed edit set.' },
  { id: 'protect', words: ['keep', 'leave', 'protect', 'preserve', 'untouched', 'dont touch', "don't touch", 'unchanged', 'as is'], reason: 'cannot do that in Lite: there is no way to protect a region from an edit.' },
  { id: 'geometry', words: ['crop', 'rotate', 'flip', 'resize', 'zoom', 'straighten', 'mirror', 'scale', 'sharpen', 'blur', 'denoise', 'noise', 'upscale', 'sharper', 'blurry', 'grain'], reason: 'cannot do that in Lite: cropping, rotating, sharpening and noise changes are not in the fixed edit set.' },
  { id: 'style', words: ['black and white', 'sepia', 'vintage', 'cartoon', 'painting', 'sketch', 'vignette', 'hdr', 'filter', 'style', 'retro', 'dramatic', 'moody', 'cinematic', 'sunset', 'glow'], reason: 'cannot do that in Lite: style filters are not in the fixed edit set.' },
]);
// Example phrases offered as "nearest supported phrases" (design 5, flow step 3).
export const EXAMPLES = Object.freeze([
  { text: 'less green', words: ['green', 'tint', 'pink', 'magenta', 'colour', 'color', 'cast'] },
  { text: 'a bit more contrast', words: ['contrast', 'flat', 'punch', 'pop', 'dramatic', 'hdr', 'sharp', 'sharpen', 'sharper', 'vignette'] },
  { text: 'brighter water', words: ['bright', 'brighter', 'light', 'dark', 'sun', 'sunset', 'glow', 'water', 'sea', 'exposure'] },
  { text: 'warmer', words: ['warm', 'cool', 'cold', 'orange', 'yellow', 'temperature', 'sepia', 'vintage', 'retro', 'sunset'] },
  { text: 'more saturated', words: ['saturation', 'vivid', 'vibrant', 'colourful', 'colorful', 'colours', 'colors', 'cartoon', 'painting'] },
  { text: 'less haze', words: ['haze', 'hazy', 'fog', 'murky', 'clear', 'blur', 'blurry', 'noise', 'grain', 'denoise'] },
  { text: 'more red', words: ['red', 'reds', 'coral'] },
  { text: 'auto-correct', words: ['fix', 'better', 'enhance', 'improve', 'correct', 'auto', 'filter', 'style'] },
  { text: 'a lot darker', words: ['darker', 'dim', 'dark', 'moody', 'black', 'night'] },
  { text: 'reset all', words: ['reset', 'undo', 'revert', 'original', 'start'] },
]);
export const DEFAULT_SUGGESTIONS = Object.freeze(['less green', 'a bit more contrast', 'brighter water', 'auto-correct']);
