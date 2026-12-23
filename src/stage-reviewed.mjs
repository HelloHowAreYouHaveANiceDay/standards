import { requireCleanBaseline } from './legacy-baseline.mjs';
import { revalidatePlan } from './revalidate-plan.mjs';
import { withDisposableClone } from './disposable-clone.mjs';
import { indexReviewedCandidate } from './index-candidate.mjs';
import { verifyCandidate } from './verify-candidate.mjs';

/** Inspect a verified candidate only during the lifetime of its isolated clone. */
export function stageReviewed(root, commit, paths, reviewed, manifest, bytes, revision, pin, expected, payload, inspect) {
  try {
    if (typeof inspect !== 'function') throw new Error();
    const args = [manifest, bytes, revision, pin, expected, payload];
    requireCleanBaseline(root, commit);
    revalidatePlan(root, commit, reviewed, ...args);
    const result = withDisposableClone(root, commit, (clone, base) => {
      const candidate = indexReviewedCandidate(clone, base, reviewed, ...args);
      if (verifyCandidate(clone, base, candidate, paths, reviewed, ...args) !== true) throw new Error();
      requireCleanBaseline(root, commit);
      return inspect(clone, base, candidate);
    });
    requireCleanBaseline(root, commit);
    return result;
  } catch {
    throw new Error('Unable to stage reviewed migration');
  }
}
