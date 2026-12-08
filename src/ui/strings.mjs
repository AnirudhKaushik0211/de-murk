// Visible text. The product name is one constant so it can be renamed with a one-line change here and the README title (owner decision 2026-12-08: De-murk).
// Terminology rule (design 1, AC-31): this level is "image processing". The words AI, chat, model and language layer never appear in LITE text.
export const PRODUCT_NAME = 'De-murk';
export const TAGLINE = 'Underwater photo colour correction';

export const TEXT = {
  privacy: 'Your photos stay in this browser tab. Nothing is uploaded.',
  level: 'Image processing with fixed filters. Nothing to download.',
  empty: 'Open a photo to begin. JPEG and PNG files work. You can also drop a file onto the preview area.',
  noPhotoAlt: 'No photo is open yet.',
  exportNote: 'Metadata such as camera details, date and location is removed from the exported file. The photo is re-encoded.',
  limits: [
    'Auto-correct is a rule of thumb. It can over-correct scenes with strong natural colour, such as a red sponge or a blue lagoon, and it cannot bring back colour that the water absorbed completely.',
    'The water-colour readout is an estimate from the pixels of this one photo. It can be wrong.',
    'Colour handling is sRGB only. Embedded colour profiles, RAW, HEIC, TIFF and animated files are not supported.',
    'One setting applies to the whole photo. It cannot give near and far parts of the scene different corrections.',
  ],
};

// Spoken or written value of a slider, e.g. "plus 20 percent" or "minus 0.5 EV".
export function valueText(param, v) {
  const sign = (x, unit) => (x === 0 ? `0 ${unit}` : `${x > 0 ? 'plus' : 'minus'} ${Math.abs(x)} ${unit}`);
  if (param.id === 'exposure') return sign(Number(v.toFixed(2)), 'EV');
  if (param.id.startsWith('levels_clip')) return `${(v * 100).toFixed(1)} percent`;
  const pct = Math.round(v * 100);
  if (param.min < 0) return sign(pct, 'percent');
  return `${pct} percent`;
}
