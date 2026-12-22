import { isDeepStrictEqual } from 'node:util';
import { captureLegacyCustom } from './legacy-baseline.mjs';
import { previewSuite } from './preview-suite.mjs';

/** Compare pinned declarations with the preview, without applying or running them. */
export function compareSuite(root, beforeCommit, afterCommit) {
  try {
    const preview = previewSuite(root, beforeCommit);
    const before = captureLegacyCustom(root, beforeCommit, ['ci/suites.json']);
    const after = captureLegacyCustom(root, afterCommit, ['ci/suites.json']);
    const { action } = preview;
    // Capture both pins before review so an invalid after pin still fails closed.
    if (action === 'review' || before.guidance.ci.suites.status !== 'declared'
      || after.guidance.ci.suites.status !== 'declared') return { action, status: 'review' };
    const matched = before.files[0].mode === after.files[0].mode
      && isDeepStrictEqual(JSON.parse(after.guidance.ci.suites.text), preview.manifest);
    return { action, status: matched ? 'matched' : 'changed' };
  } catch {
    throw new Error('Unable to compare CI suite');
  }
}
