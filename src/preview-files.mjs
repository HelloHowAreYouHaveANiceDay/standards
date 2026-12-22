import { createHash } from 'node:crypto';
import { renderLock } from './verify-lock.mjs';

function inventory(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).length !== 3
    || !['manifest', 'catalog', 'expected'].every((key) => Object.hasOwn(input, key))) throw new Error();
  const lock = renderLock(input.manifest, input.catalog, input.expected);
  const files = new Map(input.expected.files.map(({ path, sha256 }) => [path, sha256]));
  files.set('.standards/lock.json', createHash('sha256').update(lock).digest('hex'));
  return files;
}

/** Compare complete fixture inventories and canonical lock bytes without I/O. */
export function previewFiles(before, after) {
  try {
    const previous = inventory(before);
    const next = inventory(after);
    return [...new Set([...previous.keys(), ...next.keys()])].sort()
      .filter((path) => previous.get(path) !== next.get(path))
      .map((path) => ({ path, before: previous.get(path) ?? null, after: next.get(path) ?? null }));
  } catch {
    throw new Error('Unable to preview files');
  }
}
