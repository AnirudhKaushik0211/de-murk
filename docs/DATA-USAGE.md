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

- **Wide**: not part of this version.

Everything comes from the same site. Downloaded files are kept in this browser's Cache Storage (`uwe-models-v1`) until "Remove downloaded models" is chosen; after that nothing of this app remains in Cache Storage. Photos are never uploaded. On a metered connection the downloads use data.

## What development downloaded

The model files used in M8 are the ones the M0 spike downloaded and logged (`spike/logs/downloads.jsonl`, 1,129.5 MB in total for M0, including the language-model and LaMa files that M8 does not use). M8 downloaded no model file. M8 installed the npm package `@huggingface/transformers` 3.8.1 with its dependencies (onnxruntime-node 1.21.0, sharp 0.34.5); the transfer size was not measured.
