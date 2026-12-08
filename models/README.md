Model weights for local development, served at /models/ by scripts/serve.mjs. Git-ignored: weights never enter the repository.
The files are the ones the M0 spike downloaded (see docs/SPIKE-REPORT.md and spike/logs/downloads.jsonl). src/models/manifest.json lists them with size and SHA-256.
Layout: <repo>/<file>, for example Xenova/all-MiniLM-L6-v2/onnx/model_quantized.onnx.

Files above 64 MB (Regions and object removal) are hosted as parts because GitHub rejects files above 100 MB. After putting the originals here, run `node scripts/split-models.mjs` to write the `<file>.partNN` files next to them; the manifest lists them and the manager joins and verifies them. `node scripts/split-models.mjs --out models-publish` writes the tree for the separate models repository (docs/PUBLISH-CHECKLIST.md). The depth and language-model files may stay in this folder for the evaluation harness; the product does not offer them.
