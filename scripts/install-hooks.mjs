// Installs the pre-commit hook that runs scripts/precommit-scan.mjs (local to this clone: .git/hooks is not versioned).
// If git is configured with a hooks directory (core.hooksPath, for example a company-wide security hook), this script does NOT override it: it prints
// what to do and exits with code 2. In that case run `node scripts/precommit-scan.mjs` before each commit, and note that eval/run-images.mjs and the
// test suite also refuse any image file under eval/.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const root = git(['rev-parse', '--show-toplevel']);
let configured = '';
try { configured = git(['config', '--get', 'core.hooksPath'], root); } catch { configured = ''; }
if (configured) {
  console.error(`core.hooksPath is set (${configured}); not changing it. Run "node scripts/precommit-scan.mjs" before committing, or add that command to your hooks.`);
  process.exit(2);
}
const dir = path.resolve(root, git(['rev-parse', '--git-path', 'hooks'], root));
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, 'pre-commit');
const body = '#!/bin/sh\n# installed by scripts/install-hooks.mjs\nexec node scripts/precommit-scan.mjs\n';
if (fs.existsSync(file) && !fs.readFileSync(file, 'utf8').includes('precommit-scan')) { console.error(`${file} exists and is not ours; not overwriting`); process.exit(1); }
fs.writeFileSync(file, body, { mode: 0o755 });
console.log('installed', file);
