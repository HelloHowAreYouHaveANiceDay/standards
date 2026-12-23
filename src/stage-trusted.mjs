import { decodeMigrationRequest } from './migration-request.mjs';
import { renderLock } from './verify-lock.mjs';
import { stageRequest } from './stage-request.mjs';

/** Compare resolved release identity before staging the complete owned review. */
export function stageTrusted(stdout, input, root, trustedLock, inspect) {
  try {
    if (!Buffer.isBuffer(input) || !Buffer.isBuffer(trustedLock)
      || typeof inspect !== 'function') throw new Error();
    const snapshot = Buffer.from(input);
    const lockSnapshot = Buffer.from(trustedLock);
    const r = decodeMigrationRequest(snapshot);
    if (!lockSnapshot.equals(renderLock(r.manifest,
      JSON.parse(r.catalog.toString('utf8')), r.expected))) throw new Error();
    return stageRequest(stdout, snapshot, root, inspect);
  } catch {
    throw new Error('Unable to stage trusted migration');
  }
}
