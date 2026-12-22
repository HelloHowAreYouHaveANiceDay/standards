import { captureLegacyCustom } from './legacy-baseline.mjs';

/** Compare pinned declarations without inferring signer trust or authority. */
export function compareSigners(root, beforeCommit, afterCommit) {
  try {
    const paths = ['.standards/ci-local/allowed_signers.org'];
    const beforeCapture = captureLegacyCustom(root, beforeCommit, paths);
    const afterCapture = captureLegacyCustom(root, afterCommit, paths);
    const before = beforeCapture.guidance.ci.signers.status;
    const after = afterCapture.guidance.ci.signers.status;
    let status = 'review';
    if (before === 'declared' && after === 'declared') {
      const left = beforeCapture.files[0];
      const right = afterCapture.files[0];
      status = left.mode === right.mode && left.bytes.equals(right.bytes) ? 'unchanged' : 'changed';
    }
    return { before, after, status };
  } catch {
    throw new Error('Unable to compare signer policy');
  }
}
