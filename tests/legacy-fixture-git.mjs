import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function fixtureGit(args, options) {
  let result;
  try {
    result = spawnSync('git', args, { ...options, timeout: 10000, killSignal: 'SIGKILL' });
  } catch {
    throw new Error('Fixture Git failed');
  }
  if (result.error || result.signal || result.status !== 0) {
    throw new Error('Fixture Git failed');
  }
  return result.stdout.trimEnd();
}

export function fixtureBlob(root, git, bytes) {
  // Outer fixture teardown provides fallback cleanup for this private directory.
  const directory = mkdtempSync(join(root, 'legacy-blob-'));
  try {
    const file = join(directory, 'input');
    writeFileSync(file, bytes, { encoding: 'utf8', mode: 0o600 });
    return git(['hash-object', '-w', '--no-filters', '--', file]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
