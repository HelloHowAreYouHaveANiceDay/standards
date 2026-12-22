import { pinCatalog } from './pin-catalog.mjs';
import { stagePayload } from './stage-payload.mjs';

/** Stage only the exact fixture catalog bound to the independent pin and lock identity. */
export function stagePinned(parent, manifest, bytes, revision, pin, expected, payload) {
  try {
    const snapshot = pinCatalog(bytes, revision, pin);
    if (expected.revision !== pin.revision || expected.sha256 !== pin.sha256) throw new Error();
    const parsed = JSON.parse(snapshot.toString('utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)
      || !snapshot.equals(Buffer.from(JSON.stringify(parsed), 'utf8'))) throw new Error();
    return stagePayload(parent, manifest, parsed, expected, payload);
  } catch {
    throw new Error('Unable to stage pinned payload');
  }
}
