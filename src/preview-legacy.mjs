import { captureLegacy, summarizeLegacy, captureInputs } from './legacy-baseline.mjs';
import { compareResolvedMapping } from './compare-mapping.mjs';
import { planMigration } from './plan-migration.mjs';

/** Private read-only selection diagnostic bound to one immutable migration baseline. */
export function previewLegacy(root, commit, manifest, bytes, revision, pin, expected, payload) {
  try {
    const legacy = captureLegacy(root, commit);
    const baseline = summarizeLegacy(root, commit);
    const capturedInputs = captureInputs(root, commit);
    const current = planMigration(root, commit, capturedInputs,
      manifest, bytes, revision, pin, expected, payload);
    const mapping = compareResolvedMapping(legacy.plan, current.resolved);
    return { baseline, mapping, current };
  } catch {
    throw new Error('Unable to preview legacy migration');
  }
}
