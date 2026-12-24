import { isDeepStrictEqual } from 'node:util';
import { validateManifest } from '../profiles/ci-local/1.9.0/.standards/ci-local/ci.mjs';

const command = '.standards/check.mjs';
const gate = {
  id: 'standards', required: true, os: 'any', timeout_min: 30,
  run: [`node ${command}`],
};

function validate(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || manifest.schema !== 'ci-local/1' || !Array.isArray(manifest.suites)
    || validateManifest(manifest).length) throw new Error();
}

/** Insert the shared v2 gate without changing existing suites or setup. */
export function withRequiredGate(manifest) {
  try {
    validate(manifest);
    if (manifest.setup?.some((line) => line.includes(command))) throw new Error();
    const wrappers = manifest.suites.filter((suite) => suite.id === 'standards-gate');
    if (wrappers.length) {
      if (wrappers.length !== 1 || wrappers[0].required !== true
        || manifest.suites.some((suite) => suite.id === 'standards'
          || suite.run.some((line) => line.includes(command)))) throw new Error();
      return structuredClone(manifest);
    }
    let existing = false;
    for (const suite of manifest.suites) {
      if (isDeepStrictEqual(suite, gate)) {
        if (existing) throw new Error();
        existing = true;
      } else if (suite.id === 'standards' || suite.id === 'standards-gate'
        || suite.run.some((line) => line.includes(command))) throw new Error();
    }
    const result = structuredClone(manifest);
    if (!existing) {
      let index = 0;
      result.suites.forEach((suite, i) => {
        if (suite.id === 'install' || suite.id === 'sync') index = i + 1;
      });
      result.suites.splice(index, 0, structuredClone(gate));
    }
    validate(result);
    return result;
  } catch {
    throw new Error('Unable to generate required standards suite');
  }
}
