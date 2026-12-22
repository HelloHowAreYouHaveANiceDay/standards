import { previewPolicy } from './preview-policy.mjs';
import { resolve } from './resolve.mjs';

function selection({ installation }) {
  const { components, added } = resolve(installation.manifest, installation.catalog);
  return { components, added };
}

/** Preview both resolved fixture selections alongside complete file and policy deltas. */
export function previewSelection(before, after) {
  try {
    const { files, checks } = previewPolicy(before, after);
    return {
      before: selection(before),
      after: selection(after),
      files,
      checks,
      reduced: checks.some((check) => check.reduced === true),
    };
  } catch {
    throw new Error('Unable to preview selection');
  }
}
