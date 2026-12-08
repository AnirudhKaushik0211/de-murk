// Clients for the Standard model workers (M8; design 11.2, 13.3, 17). Two workers at most: the small matcher worker and one vision worker that holds
// either the depth model or the region model, never both (one heavy model at a time). A WebAssembly heap never shrinks, so switching between the two
// ends the vision worker and starts a fresh one, which returns the first model's memory. A worker starts only when its files are installed.
// On an out-of-memory error the worker is ended and that feature stays off for the rest of the session (E_OOM, design 13.3).
import { UweError } from '../core/errors.mjs';
const WORKERS = { embed: '../ai/worker-embed.mjs', vision: '../ai/worker-vision.mjs' };
export function createModelClients({ diagnostics, onFeatureOff }) {
  const off = new Set(); // features switched off for the session: 'matcher', 'depth', 'regions'
  const slots = {};
  let visionHolds = null; // 'depth' or 'regions'
  function start(kind) {
    const w = new Worker(new URL(WORKERS[kind], import.meta.url), { type: 'module' });
    const s = { w, next: 1, pending: new Map(), ready: null };
    s.ready = new Promise((resolve, reject) => { s.readyResolve = resolve; s.readyReject = reject; });
    w.onmessage = (ev) => {
      const m = ev.data;
      if (m && m.type === 'uwe-blocked') { diagnostics.blocked.push({ source: `worker-${kind}`, ...m }); return; }
      if (m && m.id === 0) { s.readyResolve(); return; }
      const p = s.pending.get(m.id);
      if (!p) return;
      s.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.ok) p.resolve(m.result); else p.reject(new UweError(m.error.code, m.error.message, m.error.code !== 'E_OOM'));
    };
    w.onerror = (e) => {
      if (e && e.preventDefault) e.preventDefault();
      const err = new UweError('E_WORKER', 'The on-device worker stopped. The feature is off until you reload the page.', false);
      s.readyReject(err);
      for (const p of s.pending.values()) { clearTimeout(p.timer); p.reject(err); }
      s.pending.clear();
      stop(kind);
    };
    slots[kind] = s;
    return s;
  }
  function stop(kind) { const s = slots[kind]; if (s) { try { s.w.terminate(); } catch (e) { /* gone */ } delete slots[kind]; } }
  async function call(kind, feature, task, args, transfer = [], timeoutMs = 0) {
    if (off.has(feature)) throw new UweError('E_OFF', 'This feature is off for this session because the device ran out of memory.', false);
    if (kind === 'vision') { if (visionHolds && visionHolds !== feature) stop('vision'); visionHolds = feature; }
    const s = slots[kind] || start(kind);
    await s.ready;
    try {
      return await new Promise((resolve, reject) => {
        const id = s.next++;
        const timer = timeoutMs ? setTimeout(() => { s.pending.delete(id); reject(new UweError('E_TIMEOUT', 'The on-device step took too long.', true)); }, timeoutMs) : null;
        s.pending.set(id, { resolve, reject, timer });
        s.w.postMessage({ id, task, args }, transfer);
      });
    } catch (e) {
      if (e && (e.code === 'E_OOM' || e.code === 'E_WORKER')) {
        stop(kind);
        if (e.code === 'E_OOM') { off.add(feature); if (onFeatureOff) onFeatureOff(feature, e); }
      }
      throw e;
    }
  }
  const copyPixels = (img) => { const rgba = new Uint8ClampedArray(img.data); return { rgba, width: img.width, height: img.height }; };
  return {
    isOff: (f) => off.has(f),
    async embed(texts, timeoutMs = 0) {
      const r = await call('embed', 'matcher', 'embed', { texts }, [], timeoutMs);
      return Array.from({ length: r.n }, (_, i) => r.data.subarray(i * r.dim, (i + 1) * r.dim));
    },
    loadMatcher: (timeoutMs) => call('embed', 'matcher', 'load', {}, [], timeoutMs),
    // img: ImageData-like {width, height, data}. Returns {width, height, data: Float32Array} (relative inverse depth).
    async depth(img) { const p = copyPixels(img); return call('vision', 'depth', 'depth', p, [p.rgba.buffer]); },
    // Returns {prompts, side, logits: Float32Array(prompts x side x side)}.
    async segment(img, prompts) { const p = copyPixels(img); return call('vision', 'regions', 'segment', { ...p, prompts }, [p.rgba.buffer]); },
    stopAll() { for (const k of Object.keys(slots)) stop(k); },
  };
}
