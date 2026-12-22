import { createHash } from 'node:crypto';

/** Bind exact catalog bytes and an observed revision to an independent pin. */
export function pinCatalog(bytes, revision, pin) {
  try {
    if (!Buffer.isBuffer(bytes)
      || typeof revision !== 'string' || revision.length !== 40 || !/^[0-9a-f]+$/.test(revision)
      || pin === null || typeof pin !== 'object'
      || ![Object.prototype, null].includes(Object.getPrototypeOf(pin))) throw new Error();
    const keys = Object.keys(pin);
    if (keys.length !== 2 || !keys.includes('revision') || !keys.includes('sha256')
      || pin.revision !== revision
      || typeof pin.sha256 !== 'string' || pin.sha256.length !== 64
      || !/^[0-9a-f]+$/.test(pin.sha256)) throw new Error();

    const snapshot = Buffer.alloc(bytes.length);
    bytes.copy(snapshot);
    if (createHash('sha256').update(snapshot).digest('hex') !== pin.sha256) throw new Error();
    return snapshot;
  } catch {
    throw new Error('Unable to pin catalog');
  }
}
