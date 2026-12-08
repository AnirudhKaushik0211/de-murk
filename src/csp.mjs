// The page CSP (design 14), single definition. index.html carries this string in a meta tag; build.mjs and a test check they are equal.
// Differences from design 14: img-src has no blob: or data: because the app never needs them (M0 showed none are required, and the preview is drawn on a canvas).
// Export uses an anchor download from a Blob, which is a navigation and not governed by img-src.
export const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  "font-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "manifest-src 'self'",
].join('; ');
