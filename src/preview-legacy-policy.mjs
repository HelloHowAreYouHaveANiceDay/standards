import { previewLegacy } from './preview-legacy.mjs';
import { diffPolicy } from './preview-policy.mjs';

/** Pair a pinned legacy preview with independently supplied policy evidence. */
export function previewLegacyPolicy(root, commit, manifest, bytes, revision, pin, expected, payload, prior, targetPolicy) {
  try {
    if (prior === null || typeof prior !== 'object' || Array.isArray(prior)
      || Object.keys(prior).length !== 3
      || !['commit', 'checks', 'policy'].every((key) => Object.hasOwn(prior, key))
      || prior.commit !== commit
      || !Array.isArray(prior.checks) || prior.checks.length === 0) throw new Error();
    for (let i = 0; i < prior.checks.length; i++) {
      const check = prior.checks[i];
      if (typeof check !== 'string' || !/^[a-z][a-z0-9-]*(?![\s\S])/.test(check)
        || (i > 0 && prior.checks[i - 1] >= check)) throw new Error();
    }
    const checks = diffPolicy(prior.checks, prior.policy, expected.checks, targetPolicy);
    const preview = previewLegacy(root, commit, manifest, bytes, revision, pin, expected, payload);
    return { preview, checks, reduced: checks.some(({ reduced }) => reduced) };
  } catch {
    throw new Error('Unable to preview legacy policy');
  }
}
