// Writes the hosted form of the model files (docs/PUBLISH-CHECKLIST.md). GitHub rejects files above 100 MB, so every file that src/models/manifest.json lists with
// `parts` is cut into those parts (<file>.part00, ...), each at most 64 MB, and each part is checked against the manifest.
//   node scripts/split-models.mjs                    writes the part files next to the originals in models/ (git-ignored), so the local server can serve them
//   node scripts/split-models.mjs --out <dir>        also writes the publishable tree to <dir>: every offered file (split ones as parts), .nojekyll and a README with licences
// The tree is what the owner commits to the separate models repository (de-murk-models). Nothing is uploaded by this script.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
export function splitModels({ modelsDir = path.join(REPO, 'models'), outDir = null, manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'src', 'models', 'manifest.json'), 'utf8')) } = {}) {
  const written = [];
  const put = (rel, buf, targetDir) => { const p = path.join(targetDir, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, buf); written.push(`${targetDir === outDir ? 'out' : 'models'}: ${rel}`); };
  for (const m of manifest.models) {
    if (m.base === 'app') continue; // runtimes live in the app, not in the models site
    for (const f of m.files) {
      const src = fs.readFileSync(path.join(modelsDir, ...f.path.split('/')));
      if (sha(src) !== f.sha256) throw new Error(`${f.path}: the local file does not match the manifest (run scripts/make-manifest.mjs or fetch the file again)`);
      if (f.parts) {
        let o = 0;
        for (const p of f.parts) {
          const b = src.subarray(o, o + p.size); o += p.size;
          if (sha(b) !== p.sha256) throw new Error(`${p.path}: part hash differs from the manifest`);
          put(p.path, b, modelsDir);
          if (outDir) put(p.path, b, outDir);
        }
        if (o !== src.length) throw new Error(`${f.path}: parts do not cover the file`);
      } else if (outDir) put(f.path, src, outDir);
    }
  }
  if (outDir) {
    fs.writeFileSync(path.join(outDir, '.nojekyll'), '');
    const rows = manifest.models.filter((m) => m.base !== 'app').map((m) => `| ${m.name} | ${m.repo} (revision ${m.revision.slice(0, 10)}) | ${m.licence} | ${m.source} |`);
    fs.writeFileSync(path.join(outDir, 'README.md'), ['# De-murk model files', '', 'Static hosting of the optional model downloads of the De-murk editor. Nothing here is code. The editor fetches these files only after the user confirms a download. Large files are split into parts of at most 64 MB (`.partNN`) because GitHub rejects files above 100 MB; the editor joins and verifies them.', '', '| Model | Upstream | Licence (as stated upstream) | Source |', '|---|---|---|---|', ...rows, '', 'Licence and training-data notes for every file: the app repository, `docs/THIRD-PARTY-LICENCES.md`. The object-removal weights were trained on Places2 (non-commercial research and education terms).', ''].join('\n'));
  }
  return written;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--out');
  const written = splitModels({ outDir: i >= 0 ? path.resolve(process.argv[i + 1]) : null });
  for (const w of written) console.log(w);
  console.log(`${written.length} files written`);
}
