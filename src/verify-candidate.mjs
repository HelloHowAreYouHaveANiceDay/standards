import { revalidatePlan } from './revalidate-plan.mjs';
import { checkReviewed } from './check-staged.mjs';
import { captureInputs } from './legacy-baseline.mjs';
import { planMigration } from './plan-migration.mjs';

/** Verify reviewed preservation and an empty repeat without applying changes. */
export function verifyCandidate(root, commit, candidate, paths, reviewed, manifest, bytes, revision, pin, expected, payload) {
  try {
    const { current } = revalidatePlan(root, commit, reviewed, manifest, bytes, revision, pin, expected, payload);
    if (checkReviewed(root, commit, candidate, paths, current.plan).status !== 'matched') throw new Error();
    const captured = captureInputs(root, candidate);
    if (planMigration(root, candidate, captured, manifest, bytes, revision, pin, expected, payload).plan.length !== 0) {
      throw new Error();
    }
    return true;
  } catch {
    throw new Error('Unable to verify migration candidate');
  }
}
