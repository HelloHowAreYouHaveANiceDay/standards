import { compareSuite } from './compare-suite.mjs';
import { compareSigners } from './compare-signers.mjs';
import { checkPreservation } from './check-preservation.mjs';
import { matchesStagedScope } from './legacy-baseline.mjs';

/** Check exact reviewed scope and preservation at the same pinned commits. */
export function checkReviewed(root, beforeCommit, afterCommit, paths, plan) {
  try {
    const scope = matchesStagedScope(root, beforeCommit, afterCommit, plan);
    const staged = checkStaged(root, beforeCommit, afterCommit, paths);
    const status = scope && staged.status === 'matched' ? 'matched' : 'review';
    return { status, scope, staged };
  } catch {
    throw new Error('Unable to check reviewed migration');
  }
}

/** Check all pinned staging evidence without applying changes or deciding cutover. */
export function checkStaged(root, beforeCommit, afterCommit, paths) {
  try {
    const suite = compareSuite(root, beforeCommit, afterCommit);
    const signers = compareSigners(root, beforeCommit, afterCommit);
    const preservation = checkPreservation(root, beforeCommit, afterCommit, paths);
    const status = suite.status === 'matched' && signers.status === 'unchanged'
      && preservation.status === 'preserved' ? 'matched' : 'review';
    return { status, suite, signers, preservation };
  } catch {
    throw new Error('Unable to check staged preservation');
  }
}
