import { revalidateMigrationRequest } from './migration-request.mjs';

/** Require preserved policy and an exact mapping; this does not authorize staging. */
export function requireMappedPolicy(stdout, input, root) {
  try {
    const value = revalidateMigrationRequest(stdout, input, root);
    const result = value.review.migration.policy.result;
    if (result.reduced !== false || result.preview.mapping.status !== 'matched') {
      throw new Error();
    }
    return value;
  } catch {
    throw new Error('Unable to preserve mapped policy');
  }
}
