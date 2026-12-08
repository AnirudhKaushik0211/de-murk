// Anonymous check of a deployed site (docs/PUBLISH-CHECKLIST.md, builder-security: the site is public, so it must be fetchable without any credential).
//   node scripts/check-deployed.mjs <app-url> [<models-url>]
// Example: node scripts/check-deployed.mjs https://<user>.github.io/de-murk/ https://<user>.github.io/de-murk-models/
// Sends plain GET requests: no cookies, no Authorization header, no credentials. Requires HTTP 200 for the page files and verifies every file of
// build-manifest.json by size and SHA-256. With a models URL it also requires every offered model file (or its parts) to be there with the right size.
// Exit code 1 when anything fails. It only reads; it changes nothing.
import crypto from 'node:crypto';
const [appArg, modelsArg] = process.argv.slice(2);
if (!appArg || !/^(https:\/\/|http:\/\/127\.0\.0\.1[:/])/.test(appArg)) { console.error('usage: node scripts/check-deployed.mjs https://<user>.github.io/de-murk/ [https://<user>.github.io/de-murk-models/]'); process.exit(2); }
const app = appArg.endsWith('/') ? appArg : appArg + '/';
const models = modelsArg ? (modelsArg.endsWith('/') ? modelsArg : modelsArg + '/') : null;
let failed = 0;
const check = (name, ok, detail) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
const get = (url) => fetch(url, { method: 'GET', credentials: 'omit', redirect: 'follow', headers: { 'cache-control': 'no-cache' } });
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
for (const f of ['index.html', 'results.html', 'sw.js', 'src/ui/app.mjs', 'css/app.css', 'build-manifest.json', 'src/models/manifest.json', 'data/results.json']) {
  try { const r = await get(app + f); check(`anonymous GET ${f} answers 200`, r.status === 200, `status ${r.status}`); } catch (e) { check(`anonymous GET ${f}`, false, e.message); }
}
let bm = null;
try { bm = await (await get(app + 'build-manifest.json')).json(); } catch (e) { check('build-manifest.json is readable', false, e.message); }
if (bm) {
  let bad = 0;
  for (const [rel, meta] of Object.entries(bm.files)) {
    if (rel.startsWith('vendor/') && meta.size > 5e6) { const r = await get(app + rel); if (r.status !== 200) bad++; await r.arrayBuffer(); continue; }
    const r = await get(app + rel);
    const buf = Buffer.from(await r.arrayBuffer());
    if (r.status !== 200 || buf.length !== meta.size || sha(buf) !== meta.sha256) { bad++; console.log(`  mismatch ${rel}: status ${r.status}, ${buf.length} bytes`); }
  }
  check(`all ${Object.keys(bm.files).length} files of build-manifest.json match their size and SHA-256 (build ${bm.buildHash})`, bad === 0, bad ? `${bad} differ` : '');
}
try {
  const html = await (await get(app + 'index.html')).text();
  check('index.html carries the Content-Security-Policy meta tag with script-src self and wasm-unsafe-eval only', /http-equiv="Content-Security-Policy"/.test(html) && /script-src 'self' 'wasm-unsafe-eval';/.test(html) && !/unsafe-inline/.test(html));
} catch (e) { check('index.html CSP', false, e.message); }
if (models) {
  try {
    const man = await (await get(app + 'src/models/manifest.json')).json();
    check('the manifest names the models site this check was given', new URL(man.modelsBase, app).href === models, `${man.modelsBase} resolves to ${new URL(man.modelsBase, app).href}`);
    let bad = 0, n = 0;
    for (const m of man.models) {
      if (m.base === 'app') continue;
      for (const f of m.files) for (const p of (f.parts || [{ path: f.path, size: f.size }])) {
        n++;
        // Full GET, counting the decoded bytes received: GitHub Pages gzips responses, so Content-Length is the compressed size and must not be trusted.
        let status = 0, got = 0;
        try {
          const r = await get(models + p.path);
          status = r.status;
          if (r.body) for await (const c of r.body) got += c.length;
        } catch (e) { status = 0; }
        if (status !== 200 || got !== p.size) { bad++; console.log(`  missing or wrong size: ${p.path} (status ${status}, ${got} bytes received, expected ${p.size})`); }
      }
    }
    check(`all ${n} model files or parts are served anonymously with the manifest size`, bad === 0, bad ? `${bad} failed` : '');
  } catch (e) { check('models site', false, e.message); }
}
console.log(failed ? `\n${failed} check(s) failed. Do not announce the site.` : '\nanonymous fetch ok');
process.exit(failed ? 1 : 0);
