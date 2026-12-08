// Transformers.js 3.8.1 set-up for the model workers (design 12.2, 13.2; M0 findings). Imported by worker entry files after workers/lockdown.mjs.
// - Files come only from Cache Storage "uwe-models-v1", which the model manager fills after consent. Remote and local loading are both off, so a worker
//   can never download a model by itself: a missing file is an error, not a request.
// - The runtime (ONNX Runtime Web, bundled in 3.8.1) is the vendored same-origin copy, single-threaded WASM (no cross-origin isolation on Pages).
// - Transformers.js 3.8.1 hard-codes the cache name "transformers-cache"; the custom-cache hook is the supported way to use our own name (spike report).
import * as T from '../../vendor/transformers/transformers.min.js';
export const CACHE_NAME = 'uwe-models-v1';
const appBase = new URL('../../', import.meta.url);
export const MODELS_PATH = new URL('models/', appBase).pathname;
// Transformers.js refuses to start with both local and remote loading off, so local loading points at a prefix that does not exist on the server.
// The cache hook maps that prefix to the real file URL the manager stored. On a cache miss the library's own request goes to the missing prefix,
// gets 404, and fails: no model byte can be fetched without the manager.
const CACHE_ONLY = MODELS_PATH + 'uwe-cache-only/';
const { env } = T;
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = CACHE_ONLY;
env.useBrowserCache = false;
env.useFSCache = false;
const cacheP = caches.open(CACHE_NAME);
export function cacheUrl(key) {
  const u = new URL(String(key), appBase);
  return u.pathname.startsWith(CACHE_ONLY) ? new URL(MODELS_PATH + u.pathname.slice(CACHE_ONLY.length), appBase).href : null;
}
env.useCustomCache = true;
env.customCache = {
  match: async (key) => { const u = cacheUrl(key); return u ? (await cacheP).match(u) : undefined; },
  put: async () => {}, // the manager is the only writer
};
env.backends.onnx.wasm.wasmPaths = new URL('vendor/transformers/', appBase).href;
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;
export { T };
// Errors that mean the device ran out of memory (ORT aborts with a bare number or a bad_alloc text; allocation failures are RangeErrors).
export function isOutOfMemory(e) {
  if (typeof e === 'number') return true;
  const s = String(e && (e.message || e));
  return e instanceof RangeError || /out of memory|bad_alloc|Array buffer allocation failed|memory access out of bounds|Aborted\(|^\d+$/i.test(s);
}
