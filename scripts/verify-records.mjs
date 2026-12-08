// Re-checks the chain of evaluation records (eval-plan 9.5): sequence numbers, previous-record hashes, header/name agreement, footers.
// Exit code 1 when any problem is found.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyChain, listRecords } from '../eval/lib/records.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'eval', 'records');
const problems = verifyChain(dir);
console.log(`${listRecords(dir).length} record(s) in eval/records`);
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('record chain ok');
