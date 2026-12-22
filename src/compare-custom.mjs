import { captureLegacyCustom } from './legacy-baseline.mjs';

/** Compare pinned custom file evidence, exposing only paths and change codes. */
export function compareCustom(root, beforeCommit, afterCommit, paths) {
  try {
    const before = captureLegacyCustom(root, beforeCommit, paths);
    const after = captureLegacyCustom(root, afterCommit, paths);
    const files = before.files.map((old, index) => {
      const next = after.files[index];
      let status;
      if (old.status === 'wrong-type' || next.status === 'wrong-type') status = 'wrong-type';
      else if (old.status === 'missing') status = next.status === 'missing' ? 'missing' : 'added';
      else if (next.status === 'missing') status = 'removed';
      else {
        const modeChanged = old.mode !== next.mode;
        const bytesChanged = !old.bytes.equals(next.bytes);
        status = modeChanged ? (bytesChanged ? 'both' : 'mode') : (bytesChanged ? 'content' : 'unchanged');
      }
      return { path: old.path, status };
    });
    return { files };
  } catch {
    throw new Error('Unable to compare custom files');
  }
}
