# Data usage

MB means 10^6 bytes. Sizes are the byte counts in `src/models/manifest.json`.

## What a visitor downloads

- **Lite**: the page itself (HTML, CSS and JavaScript modules, plus the 0.6 MB synthetic sample if it is opened). No runtime library and no model is fetched. Lite works with none of the downloads below.
- **Standard** (optional, each part chosen separately in the Models panel, after a consent dialog that states the size):

| Part | Size | Notes |
|---|---|---|
| On-device runtime (Transformers.js 3.8.1 with ONNX Runtime Web) | 22.5 MB | Fetched once, with the first part chosen |
| Request matcher (Xenova/all-MiniLM-L6-v2, 8-bit) | 23.7 MB | |
| Depth for the water estimate (onnx-community/depth-anything-v2-small, uint8) | 27.3 MB | Did not improve colour on the benchmark (gate G2, see `docs/EVAL-REPORT.md`) |
| Regions by name (Xenova/clipseg-rd64-refined, uint8) | 141.8 MB | Slow and large (about 1.2 GB of memory while it runs) |

Matcher plus depth with the runtime: 73.5 MB. All three parts with the runtime: 215.2 MB.

- **Wide** (optional, M9, each part chosen separately, after the same consent dialog):
| Part | Size | Notes |
|---|---|---|
| Language-model runtime (WebLLM 0.2.89) | 6.8 MB | Fetched once with the language model |
| Language model, 16-bit build (mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC, 11 files plus the 5.7 MB model library) | 290.9 MB | Offered when the graphics processor supports 16-bit shaders (checked before the dialog); needs WebGPU |
| Language model, 32-bit build (mlc-ai/Qwen2.5-0.5B-Instruct-q4f32_1-MLC) | 290.8 MB | Offered instead on WebGPU devices without 16-bit shaders; only one of the two builds is ever offered |
| Object-removal runtime (ONNX Runtime Web loader with WebGPU and WebAssembly) | 0.4 MB | Fetched once with object removal; it also uses the 22.5 MB Standard runtime files |
| Object removal (Carve/LaMa-ONNX lama_fp32.onnx) | 208.0 MB | Generative mode; trained on Places2 (non-commercial research and education terms) |
Both Wide parts with the runtimes they need, on a 16-bit device with nothing else installed: 528.6 MB. Every part of every level (one language-model build): 721.3 MB.
Everything comes from the same site. Downloaded files are kept in this browser's Cache Storage (`uwe-models-v1`, and for the language model the three names WebLLM reads: `webllm/config`, `webllm/wasm`, `webllm/model`) until "Remove downloaded models" is chosen; after that nothing of this app remains in Cache Storage (the WebLLM names may stay as empty caches; only entries under this app's models path are deleted from them). Photos are never uploaded. On a metered connection the downloads use data.

## What development downloaded

The model files used in M8 are the ones the M0 spike downloaded and logged (`spike/logs/downloads.jsonl`, 1,129.5 MB in total for M0, including the language-model and LaMa files that M8 does not use). M8 downloaded no model file. M8 installed the npm package `@huggingface/transformers` 3.8.1 with its dependencies (onnxruntime-node 1.21.0, sharp 0.34.5); the transfer size was not measured.

M9 downloaded no model file either: the language-model, model-library and LaMa files are the M0 downloads (`spike/logs/downloads.jsonl`), copied into the git-ignored `models/` folder. M9 installed the npm package `@mlc-ai/web-llm` 0.2.89 (with `@mlc-ai/web-runtime`, `web-tokenizers`, `web-xgrammar`, `@types/chrome`, `@webgpu/types`, `loglevel`); the transfer size was not measured. The upstream ONNX Runtime MIT licence text (1,073 bytes) was fetched once from the onnxruntime repository at commit 89f8206ba4.
