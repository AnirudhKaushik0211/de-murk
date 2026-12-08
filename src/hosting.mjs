// Where the model files are hosted, relative to the app root (the folder that holds index.html). One definition, read by the service worker and the worker lockdown (both
// allow this path next to the app path), by scripts/make-manifest.mjs (manifest.modelsBase) and by the model manager (through the manifest).
// 'models/' is the local default: scripts/serve.mjs serves the git-ignored models/ folder there. For the published site the models live in a second GitHub Pages
// repository on the same origin, so the published build is made with
//   node scripts/build.mjs --models-base ../<models-repository>/
// which rewrites this constant and the manifest in dist/ only (docs/PUBLISH-CHECKLIST.md). It must be a relative path that ends with a slash.
export const MODELS_BASE = '../de-murk-models/';
