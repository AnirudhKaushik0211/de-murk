// M0 spike worker: WebLLM engine handler in a dedicated worker. Lockdown first (design 14 layer 3).
import './lockdown.mjs';
import './instr.mjs';
import { WebWorkerMLCEngineHandler } from '/vendor/web-llm/index.js';

const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (msg) => handler.onmessage(msg);
