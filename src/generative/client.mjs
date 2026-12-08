// Page-side client of the object-removal worker (WIDE, M9; design 13.3, 17). One call, fill(rgb, mask), with a cancel that ends the worker (a fill takes about
// 30 s on the processor and cannot be interrupted any other way) and an out-of-memory path that turns the feature off for the session (E_OOM, recoverable: false).
// The worker is ended after `idleMs` without a request, which returns its memory (a WebAssembly heap never shrinks).
import { UweError } from '../core/errors.mjs';
const WORKER_URL = new URL('./worker-lama.mjs', import.meta.url);
export function createFillClient({ diagnostics = null, idleMs = 60000, onOff = null } = {}) {
  let w = null, next = 1, off = false, idleTimer = null, ready = null;
  const pending = new Map();
  const info = { fills: 0, lastMs: null, lastLoadMs: null };
  function stop(reason) {
    clearTimeout(idleTimer); idleTimer = null;
    if (w) { try { w.terminate(); } catch (e) { /* gone */ } w = null; ready = null; }
    for (const p of pending.values()) p.reject(reason || new UweError('E_CANCELLED', 'The fill was cancelled.', true));
    pending.clear();
  }
  function start() {
    w = new Worker(WORKER_URL, { type: 'module', name: 'lama' });
    ready = new Promise((resolve, reject) => { w.__ok = resolve; w.__bad = reject; });
    w.onmessage = (ev) => {
      const m = ev.data;
      if (m && m.type === 'uwe-blocked') { if (diagnostics) diagnostics.blocked.push({ source: 'worker-lama', ...m }); return; }
      if (m && m.id === 0) { w.__ok(); return; }
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.resolve(m.result); else p.reject(new UweError(m.error.code, m.error.message, m.error.code !== 'E_OOM'));
    };
    w.onerror = (e) => {
      if (e && e.preventDefault) e.preventDefault();
      const err = new UweError('E_WORKER', 'The object-removal worker stopped.', false);
      if (w && w.__bad) w.__bad(err);
      stop(err);
    };
  }
  // rgb: Uint8Array(512*512*3), mask: Uint8Array(512*512) (0 or 1). Returns { rgb, ms, loadMs }.
  async function fill(rgb, mask) {
    if (off) throw new UweError('E_OFF', 'Object removal is off for this session because the device ran out of memory.', false);
    clearTimeout(idleTimer);
    if (!w) start();
    await ready;
    try {
      const r = await new Promise((resolve, reject) => {
        const id = next++;
        pending.set(id, { resolve, reject });
        const a = rgb.slice(), b = mask.slice();
        w.postMessage({ id, task: 'run', args: { rgb: a, mask: b } }, [a.buffer, b.buffer]);
      });
      info.fills++; info.lastMs = r.ms; info.lastLoadMs = r.loadMs;
      return r;
    } catch (e) {
      if (e && e.code === 'E_OOM') { off = true; stop(e); }
      throw e;
    } finally { if (w) idleTimer = idleMs > 0 ? setTimeout(() => stop(), idleMs) : null; }
  }
  return { fill, cancel: () => stop(), info, get isOff() { return off; }, get busy() { return pending.size > 0; } };
}
