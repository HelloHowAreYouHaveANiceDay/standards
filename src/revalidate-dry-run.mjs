import { requireCleanBaseline } from './legacy-baseline.mjs';
import { revalidateEnforcement } from './review-enforcement.mjs';
import { revalidatePlan } from './revalidate-plan.mjs';

/** Bind the full CLI review to its inner plan on a clean pinned checkout. */
export function revalidateDryRun(stdout, evidence, root, commit, paths, manifest, bytes, revision, pin, expected, payload, prior, targetPolicy) {
  try {
    if (typeof stdout !== 'string' || !stdout.endsWith('\n')) throw new Error();
    requireCleanBaseline(root, commit);
    const fresh = revalidateEnforcement(stdout.slice(0, -1), evidence, root, commit, paths,
      manifest, bytes, revision, pin, expected, payload, prior, targetPolicy);
    const planText = JSON.stringify(fresh.migration.policy.result.preview.current);
    revalidatePlan(root, commit, planText, manifest, bytes, revision, pin, expected, payload);
    requireCleanBaseline(root, commit);
    return { review: fresh, planText };
  } catch {
    throw new Error('Unable to revalidate dry run');
  }
}
