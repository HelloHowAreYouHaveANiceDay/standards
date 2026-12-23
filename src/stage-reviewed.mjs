import { requireCleanBaseline } from './legacy-baseline.mjs';
import { revalidatePlan } from './revalidate-plan.mjs';
import { withDisposableClone } from './disposable-clone.mjs';
import { stagingInventory } from './staging-inventory.mjs';
import { indexCandidate } from './index-candidate.mjs';
import { verifyCandidate } from './verify-candidate.mjs';

/** Inspect a verified candidate only during the lifetime of its isolated clone. */
export function stageReviewed(root, commit, paths, reviewed, manifest, bytes, revision, pin, expected, payload, inspect) {
  try {
    if (typeof inspect !== 'function') throw new Error();
    const args = [manifest, bytes, revision, pin, expected, payload];
    requireCleanBaseline(root, commit);
    revalidatePlan(root, commit, reviewed, ...args);
    const result = withDisposableClone(root, commit, (clone, base) => {
      const { before, current } = revalidatePlan(clone, base, reviewed, ...args);
      const next = stagingInventory(clone, base, before, ...args);
      const candidate = indexCandidate(clone, base, before, next, current.plan);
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
