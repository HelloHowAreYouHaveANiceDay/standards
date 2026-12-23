import { createHash } from 'node:crypto';
import { reviewMigration } from './review-migration.mjs';

function snapshotDigest(value) {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length === 0 || Buffer.byteLength(value, 'utf8') > 1048576) {
    throw new Error();
  }
  // UTF-8 encoding replaces lone surrogates; reject them before hashing exact bytes.
  for (let i = 0; i < value.length; i++) {
    const unit = value.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff)) throw new Error();
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new Error();
    }
  }
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Bind opaque enforcement snapshots to a private dry run without establishing trust. */
export function reviewEnforcement(evidence, root, commit, paths, ...args) {
  try {
    if (evidence === null || typeof evidence !== 'object' || Object.getPrototypeOf(evidence) !== Object.prototype) {
      throw new Error();
    }
    const fields = ['commit', 'rules', 'protection', 'bypass'];
    const keys = Reflect.ownKeys(evidence);
    if (keys.length !== fields.length || !fields.every((field) => Object.hasOwn(evidence, field)) ||
        evidence.commit !== commit) throw new Error();
    const enforcement = {
      rules: snapshotDigest(evidence.rules),
      protection: snapshotDigest(evidence.protection),
      bypass: snapshotDigest(evidence.bypass),
    };
    const migration = reviewMigration(root, commit, paths, ...args);
    return { migration, enforcement };
  } catch {
    throw new Error('Unable to review enforcement');
  }
}

/** Require exact primitive review text; matching snapshots do not authorize staging. */
export function revalidateEnforcement(reviewed, evidence, root, commit, paths, ...args) {
  try {
    const fresh = reviewEnforcement(evidence, root, commit, paths, ...args);
    if (typeof reviewed !== 'string' || reviewed !== JSON.stringify(fresh)) throw new Error();
    return fresh;
  } catch {
    throw new Error('Unable to review enforcement');
  }
}
