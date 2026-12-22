import { planPinned } from './stage-pinned.mjs';
import { planManifest } from './plan-manifest.mjs';
import { planSuite } from './plan-suite.mjs';

/** Combine a pinned payload, explicit manifest and suite into one read-only delta. */
export function planMigration(root, commit, before, manifest, bytes, revision, pin, expected, payload) {
  try {
    const managed = planPinned(before.managed, manifest, bytes, revision, pin, expected, payload);
    const catalog = JSON.parse(bytes.toString('utf8'));
    const selection = planManifest(before.manifest, manifest, catalog);
    const suite = planSuite(root, commit, before.suite);
    const deltas = new Map();
    for (const delta of [...managed, ...selection.plan, ...suite.plan]) {
      if (deltas.has(delta.path)) throw new Error();
      deltas.set(delta.path, delta);
    }
    const plan = [...deltas.keys()].sort().map((path) => deltas.get(path));
    return { commit, resolved: selection.resolved, preview: suite.preview, plan };
  } catch {
    throw new Error('Unable to plan migration');
  }
}
