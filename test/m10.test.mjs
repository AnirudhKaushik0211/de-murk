// M10 (hardening and publish preparation): CSP, loopback binds, one product name, the results page data, the owner decisions of 2026-12-08 (depth and the
// language model left the product), claims wording, and the publish scan.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CSP } from '../src/csp.mjs';
import { PRODUCT_NAME } from '../src/ui/strings.mjs';
import { buildResults } from '../scripts/make-results.mjs';
import { scanTracked, scanRepo } from '../scripts/publish-scan.mjs';
import { build } from '../scripts/build.mjs';
import { makeAllowlist, modelsPathFor } from '../src/net-allowlist.mjs';
import { MODELS_BASE } from '../src/hosting.mjs';
import os from 'node:os';
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const tracked = () => execFileSync('git', ['ls-files', '-z'], { cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean);

test('CSP: every page carries exactly src/csp.mjs, and script-src is self and wasm-unsafe-eval only', () => {
  const dirs = Object.fromEntries(CSP.split('; ').map((d) => { const [k, ...v] = d.split(' '); return [k, v]; }));
  assert.deepEqual(dirs['script-src'], ["'self'", "'wasm-unsafe-eval'"]);
  assert.deepEqual(dirs['default-src'], ["'none'"]);
  for (const [k, v] of Object.entries(dirs)) for (const s of v) assert.ok(["'self'", "'none'", "'wasm-unsafe-eval'"].includes(s), `${k} allows ${s}`);
  assert.ok(!/unsafe-inline|unsafe-eval'(?!.*wasm)|https?:|\*|blob:|data:/.test(CSP.replace("'wasm-unsafe-eval'", '')), 'no inline, eval, wildcard, blob, data or remote source');
  for (const page of ['index.html', 'results.html']) {
    const metas = [...read(page).matchAll(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/g)];
    assert.equal(metas.length, 1, page);
    assert.equal(metas[0][1], CSP, page);
  }
});

test('no shipped page or module names an external host (a static check next to the browser check in smoke-m10)', () => {
  const files = tracked().filter((p) => /^(index\.html|results\.html|sw\.js|css\/|src\/)/.test(p) && /\.(html|css|mjs|js)$/.test(p));
  assert.ok(files.length > 30);
  for (const p of files) assert.ok(!/https?:\/\//i.test(read(p)), `${p} contains an external URL`);
});

test('the local servers bind 127.0.0.1 only: no wildcard address, --host option, or listen() without a loopback host anywhere in the repository', () => {
  const files = tracked().filter((p) => /\.(mjs|cjs|js)$/.test(p) && !p.startsWith('vendor/') && !p.startsWith('node_modules/') && p !== 'test/m10.test.mjs');
  for (const p of files) {
    const text = read(p);
    assert.ok(!/0\.0\.0\.0|--host|INADDR_ANY/.test(text), `${p} mentions a wildcard bind or a host option`);
    for (const m of text.matchAll(/\.listen\(([^)]*)\)/g)) assert.ok(/HOST|127\.0\.0\.1|localhost/.test(m[1]), `${p}: listen(${m[1]}) has no loopback host`);
  }
  assert.ok(/export const HOST = '127\.0\.0\.1'/.test(read('scripts/serve.mjs')));
});

test('the product name is one constant: De-murk appears in src/ui/strings.mjs only (plus documents), and the README title uses it', () => {
  assert.equal(PRODUCT_NAME, 'De-murk');
  const shipped = tracked().filter((p) => /^(index\.html|results\.html|sw\.js|css\/|src\/)/.test(p) && /\.(html|css|mjs|js|json)$/.test(p));
  for (const p of shipped) if (p !== 'src/ui/strings.mjs') assert.ok(!/de-?murk|resurface/i.test(read(p)), `${p} hard-codes a product name`);
  assert.ok(read('README.md').split('\n')[0].includes(PRODUCT_NAME));
  assert.ok(!tracked().some((p) => /^(index\.html|results\.html|src\/|scripts\/smoke)/.test(p) && /resurface/i.test(read(p))), 'the old working name is gone');
});

test('owner decisions: depth and the language model are not offered, not in the page, and kept as evidence', () => {
  const man = JSON.parse(read('src/models/manifest.json'));
  assert.deepEqual(man.models.filter((m) => !m.id.startsWith('runtime')).map((m) => m.id), ['matcher', 'regions', 'lama']);
  assert.ok(!man.models.some((m) => /llm|depth/.test(m.id)));
  const ev = JSON.parse(read('eval/evaluated-models.json'));
  assert.ok(ev.models.some((m) => m.id === 'depth') && ev.models.some((m) => m.id === 'llm-f16'));
  const html = read('index.html');
  for (const id of ['use-depth', 'depth-row', 'use-llm', 'llm-row']) assert.ok(!html.includes(`id="${id}"`), id);
  for (const p of ['src/pipeline/depth.mjs', 'src/ai/worker-vision.mjs', 'eval/depth-parity.mjs', 'eval/ac10b.mjs', 'src/lang/llm-prompt.mjs', 'src/ai/llm-client.mjs']) assert.ok(fs.existsSync(path.join(REPO, p)), `${p} stays as evidence`);
  assert.ok(!/depth|language model/i.test(read('src/ui/view-standard.mjs').replace(/\/\/.*$/gm, '')), 'the Standard view code has no depth or language-model wiring');
});

test('results page data matches the committed summary and uses the pre-registered null wordings', () => {
  const fresh = buildResults();
  assert.deepEqual(JSON.parse(read('data/results.json')), JSON.parse(JSON.stringify(fresh)), 'run: node scripts/make-results.mjs');
  assert.equal(fresh.G1.wording, 'On UIEB, underwater-specific correction was not better than a generic auto-enhance against the references.');
  assert.equal(fresh.G2.wording, 'Monocular depth did not improve colour correction on underwater images.');
  assert.equal(fresh.G3.wording, "Applying the user's intended edit after auto-correct did not move colour toward the references.");
  assert.equal(fresh.G5.wording, 'no difference detected between the 23 MB matcher and the 290 MB language model on these 14 requests');
  assert.deepEqual([fresh.G1.pass, fresh.G2.pass, fresh.G3.pass, fresh.G4.pass], [false, false, false, false]);
  assert.equal(fresh.G3.passingGroups, 1);
  assert.equal(fresh.G3.groupsTotal, 17);
  assert.deepEqual(fresh.G4.pooled['A+B exact'], { n: 15, rules: 9, matcher: 9, languageModel: 4 });
  assert.equal(fresh.G5.d, -2);
  assert.equal(fresh.heldoutImages, 642);
  // every page element the script fills exists in results.html
  const html = read('results.html');
  for (const m of read('src/ui/results.mjs').matchAll(/(?:fill|\$)\('([a-z0-9-]+)'/g)) assert.ok(html.includes(`id="${m[1]}"`), m[1]);
});

test('claims wording: no accuracy or AI-superiority claim in the page, the results page, the README lead or the manifest text', () => {
  const claim = /\b(state[- ]of[- ]the[- ]art|outperform\w*|more accurate|highly accurate|accurately|best[- ]in[- ]class|superior|smarter|AI[- ]powered|magic|perfect\w*|human[- ]level|IoU)\b/i;
  const text = [read('index.html'), read('results.html'), read('src/ui/strings.mjs'), read('src/ui/results.mjs'), read('src/models/manifest.json'), read('README.md').split('<!-- eval-results:start -->')[0]];
  for (const t of text) assert.ok(!claim.test(t), `claim words: ${t.match(claim)}`);
  assert.ok(/did not beat a generic auto-enhance/i.test(read('README.md')) && /\(G1\)/.test(read('README.md')));
  assert.ok(/understands more phrasings and asks instead of refusing/i.test(read('README.md')));
});

test('publish scan: the tracked tree holds no secret, weights, stray image, workspace path or internal reference, and the scan catches each kind', () => {
  assert.deepEqual(scanRepo(REPO), []);
  const files = { 'a.onnx': Buffer.from('x'), 'src/b.mjs': Buffer.from("const k = 'AKIAABCDEFGHIJKLMNOP';"), 'src/c.mjs': Buffer.from('C:\\Users\\someone\\x'), 'src/d.md': Buffer.from('see https://w.corp.amazon.com/x'), 'src/e.png': Buffer.from('89504e470d0a1a0a00', 'hex'), 'vendor/ok.wasm': Buffer.from('x'), 'src/f.wasm': Buffer.from('x') };
  const bad = scanTracked(Object.keys(files), (p) => files[p]);
  assert.equal(bad.length, 6, bad.join('\n'));
});

test('docs for the owner exist: publish checklist with the blocking licence item, claims ledger, third-party licences', () => {
  const list = read('docs/PUBLISH-CHECKLIST.md');
  assert.ok(/BLOCKING/.test(list) && /Places2/.test(list) && /LaMa/.test(list));
  assert.ok(!/accepted by the owner|has been accepted/i.test(list), 'the checklist does not claim acceptance');
  assert.ok(/anonymous/i.test(list) && /de-murk-models/.test(list));
  for (const p of ['docs/CLAIMS-LEDGER.md', 'docs/THIRD-PARTY-LICENCES.md']) assert.ok(fs.existsSync(path.join(REPO, p)), p);
});
test('hosting: files above 64 MB are listed as parts that add up to the file, and the manifest names the models folder of src/hosting.mjs', () => {
  const man = JSON.parse(read('src/models/manifest.json'));
  assert.equal(man.modelsBase, MODELS_BASE);
  let split = 0;
  for (const m of man.models) for (const f of m.files) {
    if (f.size > man.maxPartBytes) {
      assert.ok(f.parts && f.parts.length === Math.ceil(f.size / man.maxPartBytes), `${f.path} has parts`);
      assert.equal(f.parts.reduce((s, p) => s + p.size, 0), f.size);
      for (const p of f.parts) { assert.ok(p.size <= man.maxPartBytes && /^[0-9a-f]{64}$/.test(p.sha256) && p.path.startsWith(f.path + '.part')); }
      split++;
    } else assert.ok(!f.parts, `${f.path} is hosted whole`);
  }
  assert.equal(split, 2, 'Regions and object removal exceed the 100 MB hosting limit and are split');
});

test('hosting: --models-base rewrites dist only, is validated, and the allowlist then admits the sibling models site and nothing else', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'uwe-m10-'));
  try {
    const r = await build({ outDir: out, modelsBase: '../de-murk-models/' });
    assert.deepEqual(r.problems, []);
    assert.match(fs.readFileSync(path.join(out, 'src', 'hosting.mjs'), 'utf8'), /MODELS_BASE = '\.\.\/de-murk-models\/';/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'src', 'models', 'manifest.json'), 'utf8')).modelsBase, '../de-murk-models/');
    assert.equal(MODELS_BASE, 'models/', 'the working tree keeps the local default');
    assert.ok(!fs.existsSync(path.join(out, 'vendor', 'web-llm')), 'the language-model runtime is not published');
    assert.ok(/export const BUILD = '[0-9a-f]{16}';/.test(fs.readFileSync(path.join(out, 'sw.js'), 'utf8')), 'sw.js carries the build hash');
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
  await assert.rejects(build({ outDir: path.join(os.tmpdir(), 'uwe-m10-bad'), modelsBase: 'https://example.com/' }), /models-base/);
  await assert.rejects(build({ outDir: path.join(os.tmpdir(), 'uwe-m10-bad'), modelsBase: '../../x/' }), /models-base/);
  const app = 'https://user.github.io/de-murk/';
  const list = makeAllowlist({ origin: 'https://user.github.io', appPath: '/de-murk/', modelsPath: modelsPathFor(app, '../de-murk-models/') });
  assert.ok(list.isAllowed('https://user.github.io/de-murk-models/Carve/LaMa-ONNX/lama_fp32.onnx.part00'));
  assert.ok(list.isAllowed('https://user.github.io/de-murk/src/ui/app.mjs'));
  assert.ok(!list.isAllowed('https://user.github.io/another-project/x.js'));
  assert.ok(!list.isAllowed('https://user.github.io/de-murk-models-evil/x'), 'a longer name is not the models folder');
  assert.ok(!list.isAllowed('https://example.com/de-murk-models/x'));
});
