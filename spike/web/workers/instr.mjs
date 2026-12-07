// M0 spike instrumentation (not product code): records Worker creation, blob URLs, eval / new Function, CSP violations and selected console lines inside a worker.
const bc = new BroadcastChannel('uwe-inst');
const who = self.name || 'worker';
const post = (kind, detail) => { try { bc.postMessage({ type: 'inst', who, kind, detail }); } catch (e) { /* ignore */ } };
self.addEventListener('securitypolicyviolation', (e) => post('csp-violation', { directive: e.violatedDirective, blocked: e.blockedURI, sample: e.sample, source: e.sourceFile }));
if (self.Worker) { const W = self.Worker; self.Worker = new Proxy(W, { construct(t, args) { post('Worker', { url: String(args[0]), opts: args[1] || null }); return Reflect.construct(t, args); } }); }
if (self.URL && URL.createObjectURL) { const o = URL.createObjectURL.bind(URL); URL.createObjectURL = (b) => { post('createObjectURL', { type: b && b.type, size: b && b.size }); return o(b); }; }
const RealFunction = self.Function;
try { self.Function = new Proxy(RealFunction, { construct(t, args) { post('new Function', { len: String(args[args.length - 1] || '').length }); return Reflect.construct(t, args); }, apply(t, th, args) { post('Function()', {}); return Reflect.apply(t, th, args); } }); } catch (e) { /* ignore */ }
const realEval = self.eval; try { self.eval = function (s) { post('eval', { len: String(s).length }); return realEval(s); }; } catch (e) { /* ignore */ }
const consoleLines = []; const important = []; const tail = []; let totalLines = 0;
const IMPORTANT = /\[(W|E|F):|CPUExecutionProvider|not supported|unsupported|fall ?back|rerout|were not assigned|Node\(s\)|Fail|abort/i;
for (const lv of ['log', 'warn', 'error', 'info', 'debug']) {
  const o = console[lv].bind(console);
  console[lv] = (...a) => { totalLines++; const line = lv + ': ' + a.map((x) => { try { return typeof x === 'string' ? x : JSON.stringify(x); } catch (e) { return String(x); } }).join(' ').slice(0, 500); if (consoleLines.length < 300) consoleLines.push(line); tail.push(line); if (tail.length > 120) tail.shift(); if (IMPORTANT.test(line) && important.length < 400) important.push(line); o(...a); };
}
self.__uweConsole = consoleLines; self.__uweImportant = important; self.__uweTail = tail; self.__uweTotalLines = () => totalLines;
self.__uweMem = () => ({ jsHeap: self.performance && performance.memory ? performance.memory.usedJSHeapSize : null });


