import fs from 'node:fs';
import path from 'node:path';
import { resolve } from './resolve.mjs';
import { collectInventory } from './collect.mjs';
import { verifyInventory } from './inventory.mjs';

/** Verify installed bytes and canonical offline metadata against independent expectations. */
export function verifyLock(root, manifest, catalog, expected) {
  try {
    if (expected === null || typeof expected !== 'object' || Array.isArray(expected)
      || Object.keys(expected).length !== 4
      || !['revision', 'sha256', 'checks', 'files'].every((key) => Object.hasOwn(expected, key))
      || typeof expected.revision !== 'string' || !/^[a-f0-9]{40}(?![\s\S])/.test(expected.revision)
      || typeof expected.sha256 !== 'string' || !/^[a-f0-9]{64}(?![\s\S])/.test(expected.sha256)
      || !Array.isArray(expected.checks) || expected.checks.length === 0) throw new Error();
    for (let i = 0; i < expected.checks.length; i++) {
      const check = expected.checks[i];
      if (typeof check !== 'string' || !/^[a-z][a-z0-9-]*(?![\s\S])/.test(check)
        || (i > 0 && expected.checks[i - 1] >= check)) throw new Error();
    }
    const resolved = resolve(manifest, catalog);
    const collected = collectInventory(root);
    verifyInventory(resolved.paths, expected.files, collected);
    const files = [...expected.files]
      .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
      .map(({ path, type, sha256 }) => ({ path, type, sha256 }));
    const canonical = Buffer.from(JSON.stringify({
      schema: 2,
      revision: expected.revision,
      sha256: expected.sha256,
      components: resolved.components,
      checks: expected.checks,
      files,
    }) + '\n', 'utf8');
    if (!fs.readFileSync(path.join(root, '.standards', 'lock.json')).equals(canonical)) throw new Error();
    return true;
  } catch {
    throw new Error('Unable to verify lock');
  }
}
