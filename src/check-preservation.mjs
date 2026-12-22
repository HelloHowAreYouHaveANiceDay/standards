import { compareCustom } from './compare-custom.mjs';
import { captureLegacyGuidance } from './legacy-baseline.mjs';

/** Check preserved custom and guidance evidence at two immutable commits. */
export function checkPreservation(root, beforeCommit, afterCommit, paths) {
  try {
    const custom = compareCustom(root, beforeCommit, afterCommit, paths).files;
    const before = captureLegacyGuidance(root, beforeCommit);
    const after = captureLegacyGuidance(root, afterCommit);
    const oldByPath = new Map(before.files.map((file) => [file.path, file]));
    const nextByPath = new Map(after.files.map((file) => [file.path, file]));
    const guidancePaths = [...oldByPath.keys()].sort();
    const guidance = compareCustom(root, beforeCommit, afterCommit, guidancePaths).files.map(
      ({ path, status }) => {
        const old = oldByPath.get(path);
        const next = nextByPath.get(path);
        if (old.status === 'wrong-type' || next.status === 'wrong-type') status = 'wrong-type';
        else if (old.status === 'malformed' || next.status === 'malformed') status = 'malformed';
        return { path, status };
      });
    const preserved = custom.every(({ status }) => status === 'unchanged') &&
      guidance.every(({ status }) => status === 'unchanged' || status === 'missing') &&
      guidance.some(({ status }) => status === 'unchanged');
    return { status: preserved ? 'preserved' : 'review', custom, guidance };
  } catch {
    throw new Error('Unable to check preservation');
  }
}
