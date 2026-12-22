import { createHash } from 'node:crypto';
import { renderLock } from './verify-lock.mjs';

/** Assemble independently verified managed bytes and a canonical lock, without I/O. */
export function assemblePayload(manifest, catalog, expected, payload) {
  try {
    const lock = renderLock(manifest, catalog, expected);
    if (!Array.isArray(payload) || payload.length !== expected.files.length) throw new Error();
    const remaining = new Map(expected.files.map(({ path, sha256 }) => [path, sha256]));
    const result = [];
    for (let i = 0; i < payload.length; i++) {
      if (!Object.hasOwn(payload, i)) throw new Error();
      const entry = payload[i];
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)
        || Object.keys(entry).length !== 2
        || !['path', 'bytes'].every((key) => Object.hasOwn(entry, key)
          && Object.prototype.propertyIsEnumerable.call(entry, key))
        || typeof entry.path !== 'string' || !Buffer.isBuffer(entry.bytes)
        || !remaining.has(entry.path)
        || createHash('sha256').update(entry.bytes).digest('hex') !== remaining.get(entry.path)) {
        throw new Error();
      }
      remaining.delete(entry.path);
      result.push({ path: entry.path, bytes: Buffer.from(entry.bytes) });
    }
    if (remaining.size !== 0) throw new Error();
    result.push({ path: '.standards/lock.json', bytes: Buffer.from(lock) });
    return result.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  } catch {
    throw new Error('Unable to assemble payload');
  }
}
