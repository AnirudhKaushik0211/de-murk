# Data usage

MB means 10^6 bytes. Sizes are the byte counts in `src/models/manifest.json`.

## What a visitor downloads
Since M10 (owner decisions of 2026-12-08, `docs/DECISIONS.md` M10-01 and M10-02) the product offers three optional model downloads: the request matcher, Regions by name and object removal. The depth model and the language model were evaluated, did not help on the benchmark, and are not offered or hosted any more.
- **Lite**: the page itself (HTML, CSS and JavaScript modules, plus the 0.1 MB synthetic sample if it is opened) and the results page. No runtime library and no model is fetched. Lite works with none of the downloads below. The service worker stores these small page files in the browser (`uwe-shell-v<build>`, about 1 MB) so that the page opens offline.
- **Standard** (optional, each part chosen separately in the Models panel, after a consent dialog that states the size):
| Part | Size | Notes |
|---|---|---|
| On-device runtime (Transformers.js 3.8.1 with ONNX Runtime Web) | 22.5 MB | Fetched once, with the first part chosen |
| Request matcher (Xenova/all-MiniLM-L6-v2, 8-bit) | 23.7 MB | Understands more phrasings and asks instead of refusing on vague requests |
| Regions by name (Xenova/clipseg-rd64-refined, uint8) | 141.8 MB | Rough masks. Slow and large (about 1.2 GB of memory while it runs) |
Matcher with the runtime: 46.2 MB. Regions with the runtime: 164.3 MB. Both parts with the runtime: 188.0 MB.
- **Wide** (optional, one part, after the same consent dialog):
| Part | Size | Notes |
|---|---|---|
| Object-removal runtime (ONNX Runtime Web loader with WebGPU and WebAssembly) | 0.4 MB | Fetched once with object removal; it also uses the 22.5 MB Standard runtime files |
| Object removal (Carve/LaMa-ONNX lama_fp32.onnx) | 208.0 MB | Generative mode; trained on Places2 (non-commercial research and education terms) |
Object removal with the runtimes it needs, with nothing else installed: 230.9 MB. Every part (matcher, regions, object removal) with the runtimes: 396.4 MB.
Everything comes from the same site (a second GitHub Pages site for the model files, see `docs/PUBLISH-CHECKLIST.md`). Downloaded files are kept in this browser's Cache Storage (`uwe-models-v1`) until "Remove downloaded models" is chosen; after that only the app shell cache (`uwe-shell-v<build>`) of this app remains. Photos are never uploaded. On a metered connection the downloads use data.
Evaluated and removed (not offered, not hosted): depth (27.3 MB), the language model (290.9 MB for the 16-bit build, plus a 6.8 MB runtime). Their file lists and hashes stay in `eval/evaluated-models.json` as evidence for the held-out records.
## What development downloaded

The model files used in M8 are the ones the M0 spike downloaded and logged (`spike/logs/downloads.jsonl`, 1,129.5 MB in total for M0, including the language-model and LaMa files that M8 does not use). M8 downloaded no model file. M8 installed the npm package `@huggingface/transformers` 3.8.1 with its dependencies (onnxruntime-node 1.21.0, sharp 0.34.5); the transfer size was not measured.

M9 downloaded no model file either: the language-model, model-library and LaMa files are the M0 downloads (`spike/logs/downloads.jsonl`), copied into the git-ignored `models/` folder. M9 installed the npm package `@mlc-ai/web-llm` 0.2.89 (with `@mlc-ai/web-runtime`, `web-tokenizers`, `web-xgrammar`, `@types/chrome`, `@webgpu/types`, `loglevel`); the transfer size was not measured. The upstream ONNX Runtime MIT licence text (1,073 bytes) was fetched once from the onnxruntime repository at commit 89f8206ba4.
