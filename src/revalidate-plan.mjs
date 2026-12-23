import { captureInputs } from './legacy-baseline.mjs';
import { planMigration } from './plan-migration.mjs';

/** Revalidate an exact reviewed snapshot against freshly captured Git inputs. */
export function revalidatePlan(root, commit, reviewed, manifest, bytes, revision, pin, expected, payload) {
  try {
    const before = captureInputs(root, commit);
    const current = planMigration(root, commit, before, manifest, bytes, revision, pin, expected, payload);
    if (typeof reviewed !== 'string' || reviewed !== JSON.stringify(current)) throw new Error();
    return { before, current };
  } catch {
    throw new Error('Migration plan requires review');
  }
}
