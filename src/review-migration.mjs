import { reviewPolicyInputs } from './review-policy-inputs.mjs';
import { captureLegacyCustom } from './legacy-baseline.mjs';

/** Bind private policy and preservation evidence for a dry-run staging handoff. */
export function reviewMigration(root, commit, paths, ...args) {
  try {
    const policy = reviewPolicyInputs(root, commit, ...args);
    const captured = captureLegacyCustom(root, commit, paths);
    const custom = captured.files.map(({ path, status, mode, sha256 }) => ({ path, status, mode, sha256 }));
    const guidance = captured.guidance.files.map(({ path, status, sha256 }) => ({ path, status, sha256 }));
    const { suites, signers } = captured.guidance.ci;
    return { policy, custom, guidance,
      suites: { status: suites.status, sha256: suites.sha256 },
      signers: { status: signers.status, sha256: signers.sha256 } };
  } catch {
    throw new Error('Unable to review migration');
  }
}

/** Require exact primitive review text; matching evidence does not authorize migration. */
export function revalidateMigration(reviewed, root, commit, paths, ...args) {
  try {
    const fresh = reviewMigration(root, commit, paths, ...args);
    if (typeof reviewed !== 'string' || reviewed !== JSON.stringify(fresh)) throw new Error();
    return fresh;
  } catch {
    throw new Error('Unable to review migration');
  }
}
