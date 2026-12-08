// Capability probe for the Wide language model (design 11.3 "Build selection", 13.2; AC-18). Run before the consent dialog, so a device that cannot run the model is
// told so before anything is downloaded. WebLLM needs WebGPU. With the 16-bit shader feature the f16 build is offered, without it the f32 build, and with no
// adapter the row is disabled with the reason. The probe reads feature flags only; it never uses the user-agent string (NFR-04).
export async function probeWide(nav = globalThis.navigator) {
  if (!nav || !nav.gpu || typeof nav.gpu.requestAdapter !== 'function') return { webgpu: false, f16: false, build: null, reason: 'This browser has no WebGPU, which the on-device language model needs.' };
  let adapter = null;
  try { adapter = await nav.gpu.requestAdapter(); } catch (e) { adapter = null; }
  if (!adapter) return { webgpu: false, f16: false, build: null, reason: 'No graphics adapter is available for WebGPU on this device.' };
  const f16 = !!(adapter.features && adapter.features.has && adapter.features.has('shader-f16'));
  const maxBufferSize = adapter.limits ? adapter.limits.maxBufferSize : null;
  return { webgpu: true, f16, build: f16 ? 'f16' : 'f32', maxBufferSize, reason: null };
}
// Manifest ids of the two builds (src/models/manifest.json).
export const LLM_BUILDS = Object.freeze({ f16: 'llm-f16', f32: 'llm-f32' });
