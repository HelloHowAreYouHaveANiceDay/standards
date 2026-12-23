import { previewLegacyPolicy } from './preview-legacy-policy.mjs';

function modes(checks, policy) {
  return checks.map((id) => ({
    id, severity: policy[id].severity, hosts: [...policy[id].hosts].sort(),
  }));
}

/** Bind complete supplied policies to the pinned legacy preview, without authorizing adoption. */
export function reviewPolicyInputs(root, commit, manifest, bytes, revision, pin, expected, payload, prior, targetPolicy) {
  try {
    const result = previewLegacyPolicy(root, commit, manifest, bytes, revision, pin, expected, payload, prior, targetPolicy);
    const before = modes(prior.checks, prior.policy);
    const after = modes(expected.checks, targetPolicy);
    return { result, before, after };
  } catch {
    throw new Error('Unable to review migration policies');
  }
}

/** Recompute and compare exact review text; equality is not clearance to apply. */
export function revalidatePolicyInputs(reviewed, ...args) {
  try {
    const fresh = reviewPolicyInputs(...args);
    if (typeof reviewed !== 'string' || reviewed !== JSON.stringify(fresh)) throw new Error();
    return fresh;
  } catch {
    throw new Error('Unable to review migration policies');
  }
}
