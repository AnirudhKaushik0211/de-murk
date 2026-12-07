// Copied from fine-print-xray/scripts/browser.cjs (same owner, MIT). Local edits: evaluate() takes a timeout (default 600 s); goto() waits up to 60 s.
'use strict';
// Headless Edge over the Chrome DevTools Protocol (design 17 and 18). Node 22+ built-ins only (global WebSocket).
// Starts Edge with --remote-debugging-address=127.0.0.1 and port 0 (the OS picks a random free port, read from DevToolsActivePort).
// close() kills only the browser process tree this module started. It never touches any other process.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'];
function resolveExe(explicit) {
  for (const p of [explicit, process.env.EDGE_PATH].concat(EDGE).filter(Boolean)) { try { if (fs.statSync(p).isFile()) return p; } catch (e) { /* next */ } }
  return null;
}
function getJson(port, p) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'GET', timeout: 5000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end();
  });
}
async function waitFor(fn, ms, step) {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch (e) { /* retry */ }
    if (Date.now() > end) return null;
    await sleep(step || 150);
  }
}
function killTree(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { proc.kill('SIGKILL'); } catch (e) { /* gone */ } }
}
function rmTemp(dir) {
  for (let i = 0; i < 5; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch (e) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400); }
  }
}
class Rpc {
  constructor(url) { this.url = url; this.id = 0; this.pending = new Map(); this.handlers = []; }
  open() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);
      this.ws.onopen = () => resolve();
      this.ws.onerror = () => reject(new Error('CDP socket error'));
      this.ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch (e) { return; }
        if (msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) p.reject(new Error(p.method + ': ' + msg.error.message)); else p.resolve(msg.result);
        } else if (msg.method) for (const h of this.handlers.slice()) h(msg.method, msg.params, msg.sessionId);
      };
    });
  }
  send(method, params, ms, sessionId) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, ms || 20000);
      this.pending.set(id, { resolve, reject, method, timer });
      const m = { id, method, params: params || {} };
      if (sessionId) m.sessionId = sessionId;
      this.ws.send(JSON.stringify(m));
    });
  }
  on(fn) { this.handlers.push(fn); }
  waitEvent(name, ms) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.handlers = this.handlers.filter((x) => x !== fn); reject(new Error('no ' + name + ' within ' + ms + ' ms')); }, ms);
      const fn = (m, params) => { if (m === name) { clearTimeout(t); this.handlers = this.handlers.filter((x) => x !== fn); resolve(params); } };
      this.handlers.push(fn);
    });
  }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}
const isNet = (url) => !/^(data|blob|about):/i.test(String(url));
// opts: { exe, blockedUrls: [patterns], downloadDir, userDataDir (persistent profile, never deleted by close()), args (extra switches), omitArgs (default switches to drop) }. Returns the driver.
async function openEdge(opts) {
  opts = opts || {};
  const exe = resolveExe(opts.exe);
  if (!exe) throw new Error('Microsoft Edge was not found');
  const persistent = !!opts.userDataDir;
  const dir = persistent ? opts.userDataDir : fs.mkdtempSync(path.join(os.tmpdir(), 'fpx-edge-'));
  if (persistent) { fs.mkdirSync(dir, { recursive: true }); try { fs.rmSync(path.join(dir, 'DevToolsActivePort'), { force: true }); } catch (e) { /* stale file */ } }
  const omit = opts.omitArgs || [];
  const base = ['--headless=new', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--user-data-dir=' + dir,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking',
    '--window-size=1400,1000'].filter((a) => omit.indexOf(a) < 0);
  const proc = spawn(exe, base.concat(opts.args || [], ['about:blank']), { stdio: 'ignore' });
  const d = { attached: [], version: '', errors: [], requests: [], responses: [], violations: [], proc, dir };
  try {
    const port = await waitFor(async () => {
      const t = fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0];
      return /^\d+$/.test(t) ? Number(t) : null;
    }, 25000, 200);
    if (!port) throw new Error('Edge DevTools port file did not appear');
    const targets = await waitFor(async () => { const t = await getJson(port, '/json/list'); return t.find((x) => x.type === 'page') ? t : null; }, 20000);
    if (!targets) throw new Error('Edge page target not found');
    try { d.version = (await getJson(port, '/json/version')).Browser || ''; } catch (e) { /* optional */ }
    const cdp = new Rpc(targets.find((x) => x.type === 'page').webSocketDebuggerUrl);
    await cdp.open();
    let blocked = (opts.blockedUrls || []).slice();
    const sessions = new Set();
    cdp.on((method, p, sid) => {
      if (method === 'Runtime.exceptionThrown') {
        const ex = p.exceptionDetails;
        d.errors.push(String('exception: ' + ((ex.exception && ex.exception.description) || ex.text)).split('\n')[0]);
      }
      if (method === 'Runtime.consoleAPICalled' && p.type === 'error') d.errors.push('console.error: ' + p.args.map((a) => (a.value !== undefined ? a.value : a.description || '')).join(' ').split('\n')[0]);
      if (method === 'Network.requestWillBeSent' && isNet(p.request.url)) d.requests.push(p.request.url);
      if (method === 'Network.responseReceived' && isNet(p.response.url)) {
        d.responses.push({ url: p.response.url, status: p.response.status, fromCache: !!(p.response.fromDiskCache || p.response.fromServiceWorker), size: p.response.encodedDataLength });
      }
      if (method === 'Target.attachedToTarget' && p.sessionId) {
        (d.attached = d.attached || []).push({ type: p.targetInfo.type, url: p.targetInfo.url });
        sessions.add(p.sessionId);
        (async () => {
          const step = async (m, pr, ms) => { try { await cdp.send(m, pr || {}, ms || 3000, p.sessionId); } catch (e) { /* worker gone or domain unsupported */ } };
          if (p.targetInfo.type !== 'service_worker') {
            await step('Network.enable'); await step('Runtime.enable');
            if (blocked.length) await step('Network.setBlockedURLs', { urls: blocked });
          }
          await step('Runtime.runIfWaitingForDebugger', {}, 10000);
        })();
      }
    });
    for (const m of ['Runtime.enable', 'Network.enable', 'Page.enable']) await cdp.send(m);
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    if (blocked.length) await cdp.send('Network.setBlockedURLs', { urls: blocked });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false });
    if (opts.downloadDir) {
      fs.mkdirSync(opts.downloadDir, { recursive: true });
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: opts.downloadDir });
    }
    d.setBlocked = async (urls) => {
      blocked = urls.slice();
      await cdp.send('Network.setBlockedURLs', { urls: blocked });
      for (const s of sessions) { try { await cdp.send('Network.setBlockedURLs', { urls: blocked }, 5000, s); } catch (e) { /* gone */ } }
    };
    d.evaluate = async (expression, ms) => {
      const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, ms || 600000);
      if (r.exceptionDetails) throw new Error('evaluate failed: ' + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text));
      return r.result.value;
    };
    d.goto = async (url) => {
      const loaded = cdp.waitEvent('Page.loadEventFired', 60000);
      loaded.catch(() => {});
      const r = await cdp.send('Page.navigate', { url });
      if (r && r.errorText) throw new Error('navigate failed: ' + r.errorText);
      await loaded;
    };
    d.reload = async () => { const l = cdp.waitEvent('Page.loadEventFired', 30000); await cdp.send('Page.reload', { ignoreCache: true }); await l; };
    d.addPreload = async (source) => (await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source })).identifier;
    d.setFiles = async (selector, files) => {
      const doc = await cdp.send('DOM.getDocument', { depth: 0 });
      const n = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
      if (!n.nodeId) throw new Error('no element ' + selector);
      await cdp.send('DOM.setFileInputFiles', { nodeId: n.nodeId, files });
    };
    d.setViewport = (width, height) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    d.screenshot = async (o) => {
      const params = { format: 'png', captureBeyondViewport: !!(o && o.captureBeyondViewport) };
      const r = await cdp.send('Page.captureScreenshot', params, 60000);
      return Buffer.from(r.data, 'base64');
    };
    d.send = (method, params, ms) => cdp.send(method, params, ms);
    d.sleep = sleep;
    d.waitFor = waitFor;
    d.close = async () => {
      try { await cdp.send('Browser.close', {}, 5000); } catch (e) { /* killed below */ }
      cdp.close();
      await sleep(300);
      killTree(proc);
      if (!persistent) rmTemp(dir);
    };
    return d;
  } catch (e) {
    killTree(proc);
    if (!persistent) rmTemp(dir);
    throw e;
  }
}
module.exports = { openEdge, resolveExe, killTree, waitFor, sleep };


