import { planLegacy } from './legacy-plan.mjs';
import { resolve } from './resolve.mjs';

/** Report selection differences only; a match does not establish equivalent gates. */
export function compareMapping(legacy, hasVendor, manifest, catalog) {
  try {
    if (typeof hasVendor !== 'boolean') throw new Error();
    const old = planLegacy(legacy, hasVendor);
    const next = resolve(manifest, catalog);
    return compareResolvedMapping(old, next);
  } catch {
    throw new Error('Unable to compare migration mapping');
  }
}

/** Internal comparison of trusted legacy plan and resolved target helper results. */
export function compareResolvedMapping(old, next) {
  const oldNames = Object.keys(old.components).sort();
  const nextNames = Object.keys(next.components).sort();
  const missing = oldNames.filter((name) => !Object.hasOwn(next.components, name));
  const added = nextNames.filter((name) => !Object.hasOwn(old.components, name));
  const changed = oldNames.filter((name) => {
    if (!Object.hasOwn(next.components, name)) return false;
    const before = old.components[name];
    const after = next.components[name];
    const beforeKeys = Object.keys(before).sort();
    const afterKeys = Object.keys(after).filter((key) => key !== 'version').sort();
    return beforeKeys.length !== afterKeys.length || beforeKeys.some((key, index) =>
      key !== afterKeys[index] || before[key] !== after[key]);
  });
  const status = old.status === 'mapped' && !missing.length && !added.length && !changed.length
    ? 'matched' : 'review';
  return { status, baseline: old.status, missing, added, changed };
}
