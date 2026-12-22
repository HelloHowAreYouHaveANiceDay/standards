import { createHash } from 'node:crypto';
import { planBlobs } from './plan-blobs.mjs';
import { previewSuite } from './preview-suite.mjs';

/** Bind a pinned suite preview to independently captured original bytes. */
export function planSuite(root, commit, before) {
  try {
    planBlobs([before], [before]);
    if (before.path !== 'ci/suites.json') throw new Error();
    const preview = previewSuite(root, commit);
    if (preview.action === 'review' ||
        createHash('sha256').update(before.bytes).digest('hex') !== preview.beforeSha256) {
      throw new Error();
    }
    const after = {
      path: before.path,
      mode: before.mode,
      bytes: preview.action === 'insert'
        ? Buffer.from(JSON.stringify(preview.manifest, null, 2) + '\n', 'utf8')
        : Buffer.from(before.bytes),
    };
    return { preview, after, plan: planBlobs([before], [after]) };
  } catch {
    throw new Error('Unable to plan suite');
  }
}
