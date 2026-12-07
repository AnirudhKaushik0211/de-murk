import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkImports, parseImports, firstStatementImport, stripComments } from '../scripts/check-imports.mjs';

const REAL_SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

function tree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uwe-imports-'));
  for (const [rel, text] of Object.entries(files)) {
    const p = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
  return dir;
}
const rules = (v) => v.map((x) => x.rule).sort();
const LOCK = { 'workers/lockdown.mjs': 'export const x = 1;\n' };

test('the real src tree passes', () => {
  assert.deepEqual(checkImports(REAL_SRC), []);
});

test('parseImports finds static, side-effect, re-export and dynamic imports, ignoring comments', () => {
  const src = `// import './no.mjs'\n/* import './no2.mjs' */\nimport a from './a.mjs';\nimport { b,\n c } from "./b.mjs";\nimport './c.mjs';\nexport * from './d.mjs';\nconst x = await import('./e.mjs');\nconst s = "import './str.mjs'";\n`;
  assert.deepEqual(parseImports(src).map((i) => i.spec), ['./a.mjs', './b.mjs', './c.mjs', './d.mjs', './e.mjs']);
});

test('firstStatementImport sees through comments and ignores later imports', () => {
  assert.equal(firstStatementImport("// header\n/* more */\nimport './lockdown.mjs';\nimport x from './x.mjs';"), './lockdown.mjs');
  assert.equal(firstStatementImport("import x from './x.mjs';\nimport './lockdown.mjs';"), null);
  assert.equal(firstStatementImport("const a = 1;\nimport './lockdown.mjs';"), null);
  assert.equal(stripComments("a // b\nc").includes('b'), false);
});

test('pipeline importing core is fine; core importing pipeline is a direction violation', () => {
  const ok = tree({ ...LOCK, 'core/a.mjs': 'export const a = 1;', 'pipeline/p.mjs': "import { a } from '../core/a.mjs'; export const p = a;" });
  assert.deepEqual(checkImports(ok), []);
  const bad = tree({ ...LOCK, 'pipeline/p.mjs': 'export const p = 1;', 'core/a.mjs': "import { p } from '../pipeline/p.mjs'; export const a = p;" });
  assert.deepEqual(rules(checkImports(bad)), ['direction']);
});

test('ai and lang may not import pipeline (AI never edits pixels)', () => {
  const t = tree({ ...LOCK, 'pipeline/p.mjs': 'export const p = 1;', 'ai/a.mjs': "import { p } from '../pipeline/p.mjs'; export const a = p;", 'lang/l.mjs': "export * from '../pipeline/p.mjs';" });
  const v = checkImports(t);
  assert.deepEqual(rules(v), ['direction', 'direction']);
  assert.deepEqual(v.map((x) => x.file).sort(), ['ai/a.mjs', 'lang/l.mjs']);
});

test('a dynamic import() into pipeline from ai is also caught', () => {
  const t = tree({ ...LOCK, 'pipeline/p.mjs': 'export const p = 1;', 'ai/a.mjs': "export const f = () => import('../pipeline/p.mjs');" });
  assert.deepEqual(rules(checkImports(t)), ['direction']);
});

test('generative/ can only be imported from generative/ and ui/view-generative.mjs', () => {
  const t = tree({ ...LOCK, 'generative/g.mjs': 'export const g = 1;', 'ui/view-generative.mjs': "import { g } from '../generative/g.mjs'; export { g };", 'ui/other.mjs': "import { g } from '../generative/g.mjs'; export { g };", 'workers/w.mjs': "import { g } from '../generative/g.mjs'; export { g };" });
  const v = checkImports(t);
    assert.deepEqual([...new Set(v.map((x) => x.file))].sort(), ['ui/other.mjs', 'workers/w.mjs']);
  assert.equal(v.filter((x) => x.rule === 'generative-isolation').length, 2);
});

test('core and pipeline are DOM-free; words inside strings and comments do not count', () => {
  const t = tree({ ...LOCK, 'core/a.mjs': "export const a = document.body;", 'pipeline/b.mjs': "// window\nexport const b = 'document';", 'pipeline/c.mjs': 'const c = new OffscreenCanvas(1,1); export { c };' });
  const v = checkImports(t);
  assert.deepEqual(v.map((x) => x.file).sort(), ['core/a.mjs', 'pipeline/c.mjs']);
});

test('bare and node: specifiers and unresolved relative imports are violations', () => {
  const t = tree({ ...LOCK, 'ui/a.mjs': "import fs from 'node:fs'; import x from 'lodash'; import y from './missing.mjs';" });
  assert.deepEqual(rules(checkImports(t)), ['bare-import', 'bare-import', 'unresolved']);
});

test('worker entry files must import lockdown first (lint rule, AC-24)', () => {
  const good = tree({ ...LOCK, 'workers/pipeline-worker.mjs': "// worker\nimport './lockdown.mjs';\nimport { a } from '../core/a.mjs';", 'core/a.mjs': 'export const a = 1;', 'ai/worker-embed.mjs': "import '../workers/lockdown.mjs';" });
  assert.deepEqual(checkImports(good), []);
  const late = tree({ ...LOCK, 'core/a.mjs': 'export const a = 1;', 'workers/pipeline-worker.mjs': "import { a } from '../core/a.mjs';\nimport './lockdown.mjs';" });
  assert.deepEqual(rules(checkImports(late)), ['lockdown-first']);
  const missing = tree({ ...LOCK, 'ai/worker-seg.mjs': 'export const x = 1;' });
  assert.deepEqual(rules(checkImports(missing)), ['lockdown-first']);
  const wrongTarget = tree({ ...LOCK, 'workers/other.mjs': 'export const y = 1;', 'workers/pipeline-worker.mjs': "import './other.mjs';" });
  assert.deepEqual(rules(checkImports(wrongTarget)), ['lockdown-first']);
  const dyn = tree({ ...LOCK, 'ai/worker-llm.mjs': "const lib = await import('../workers/lockdown.mjs');" });
  assert.deepEqual(rules(checkImports(dyn)), ['lockdown-first']);
});
