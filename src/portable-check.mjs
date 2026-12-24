import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

try {
  const { verifyInstalled } = await import('./v2/verify-installed.mjs');
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const { manifest, catalog, expected } = JSON.parse(
    fs.readFileSync(new URL('../ci/standards-inputs.json', import.meta.url), 'utf8'),
  );
  if (verifyInstalled(root, manifest, catalog, expected) !== true) throw new Error();
  const child = spawnSync(process.execPath, ['.standards/ci-local/ci.mjs', 'check-manifest'], {
    cwd: root,
    shell: false,
    stdio: 'ignore',
  });
  if (child.error || child.signal || child.status !== 0) throw new Error();
} catch {
  console.error('portable check failed');
  process.exitCode = 1;
}
