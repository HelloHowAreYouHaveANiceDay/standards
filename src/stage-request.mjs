import { requireOwnedPayload } from './require-mapped-policy.mjs';
import { decodeMigrationRequest } from './migration-request.mjs';
import { stageReviewed } from './stage-reviewed.mjs';

/** Bind the complete owned review to the request before isolated inspection. */
export function stageRequest(stdout, input, root, inspect) {
  try {
    if (!Buffer.isBuffer(input) || typeof inspect !== 'function') throw new Error();
    const snapshot = Buffer.from(input);
    const { planText } = requireOwnedPayload(stdout, snapshot, root);
    const r = decodeMigrationRequest(snapshot);
    return stageReviewed(root, r.commit, r.paths, planText, r.manifest, r.catalog,
      r.revision, r.pin, r.expected, r.payload, inspect);
  } catch {
    throw new Error('Unable to stage migration request');
  }
}
