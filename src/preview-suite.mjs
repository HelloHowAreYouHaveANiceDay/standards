import { captureLegacyCi } from './legacy-baseline.mjs';
import { withRequiredGate } from './v2-required-suite.mjs';

/** Preview the required gate using only declarations at the pinned commit. */
export function previewSuite(root, commit) {
  let suites;
  try {
    ({ suites } = captureLegacyCi(root, commit));
  } catch {
    throw new Error('Unable to preview CI suite');
  }
  const review = (reason) => ({
    action: 'review', reason, beforeSha256: suites.sha256, index: null, manifest: null,
  });
  if (suites.status !== 'declared') return review('undeclared');
  try {
    const before = JSON.parse(suites.text);
    const manifest = withRequiredGate(before);
    const index = manifest.suites.findIndex((suite) => suite.id === 'standards');
    const action = manifest.suites.length > before.suites.length ? 'insert' : 'unchanged';
    return { action, reason: null, beforeSha256: suites.sha256, index, manifest };
  } catch {
    return review('conflict');
  }
}
