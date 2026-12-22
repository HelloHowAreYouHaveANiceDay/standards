import { pinCatalog } from './pin-catalog.mjs';
import { stagePayload } from './stage-payload.mjs';
import { assemblePayload } from './assemble-payload.mjs';
import { planBlobs } from './plan-blobs.mjs';

function decodePinned(bytes, revision, pin, expected) {
  const snapshot = pinCatalog(bytes, revision, pin);
  if (expected.revision !== pin.revision || expected.sha256 !== pin.sha256) throw new Error();
  const parsed = JSON.parse(snapshot.toString('utf8'));
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)
    || !snapshot.equals(Buffer.from(JSON.stringify(parsed), 'utf8'))) throw new Error();
  return parsed;
}

/** Stage only the exact fixture catalog bound to the independent pin and lock identity. */
export function stagePinned(parent, manifest, bytes, revision, pin, expected, payload) {
  try {
    const parsed = decodePinned(bytes, revision, pin, expected);
    return stagePayload(parent, manifest, parsed, expected, payload);
  } catch {
    throw new Error('Unable to stage pinned payload');
  }
}

/** Plan the exact managed Git delta from independent old bytes, without I/O. */
export function planPinned(before, manifest, bytes, revision, pin, expected, payload) {
  try {
    const catalog = decodePinned(bytes, revision, pin, expected);
    if (!Array.isArray(before)) throw new Error();
    for (const entry of before) {
      if (typeof entry?.path !== 'string' || !entry.path.startsWith('.standards/')) throw new Error();
    }
    const mapped = assemblePayload(manifest, catalog, expected, payload)
      .map(({ path, bytes }) => ({ path, mode: '100644', bytes }));
    return planBlobs(before, mapped);
  } catch {
    throw new Error('Unable to plan pinned payload');
  }
}
