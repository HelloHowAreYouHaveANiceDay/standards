import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';

function lookup(name) {
  return execFileSync('gh', ['repo', 'view', name, '--json', 'nameWithOwner,visibility'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
  });
}
export function privateTarget(name, read = lookup) {
  try {
    if (typeof name === 'string' && /^[a-z0-9][a-z0-9-]*\/[a-z0-9_][a-z0-9_.-]*$/i.test(name)) {
      const repo = JSON.parse(read(name));
      if (repo.visibility === 'PRIVATE' && repo.nameWithOwner === name) return name;
    }
  } catch { /* Never relay provider errors. */ }
  throw Error('backup destination not verified private');
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { privateTarget(process.argv.length === 3 ? process.argv[2] : undefined); }
  catch { console.error('backup destination not verified private'); process.exitCode = 1; }
}
