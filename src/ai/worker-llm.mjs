import '../workers/lockdown.mjs';
// Language-model worker (WIDE, M9; design 11.3). Hosts the WebLLM engine (vendored, vendor/web-llm/index.js) for Qwen2.5-0.5B-Instruct on WebGPU. The page talks
// to it through WebLLM's own message protocol (see ai/llm-client.mjs). The model files come from this same site: the page gives the engine an appConfig whose
// model and library URLs are same-origin, and the lockdown above (which also wraps Cache.add and addAll, the call WebLLM downloads with) blocks anything else.
// The worker never sees a photo and returns only text; the plan that text becomes is checked by lang/llm-plan.mjs and core/schema.mjs (design 10).
import { WebWorkerMLCEngineHandler } from '../../vendor/web-llm/index.js';
const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (msg) => handler.onmessage(msg);
