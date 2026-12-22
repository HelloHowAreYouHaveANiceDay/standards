import { planPinned } from './stage-pinned.mjs';
import { assemblePayload } from './assemble-payload.mjs';
import { planManifest } from './plan-manifest.mjs';
import { planSuite } from './plan-suite.mjs';
import { planBlobs } from './plan-blobs.mjs';

function validateUnion(entries) {
  const prefixes = new Map();
  for (const { path } of entries) {
    const segments = path.split('/');
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      if (segment.endsWith('.') || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i
        .test(segment.split('.')[0])) throw new Error();
      const spelling = segments.slice(0, i + 1).join('/');
      const folded = spelling.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
      const kind = i === segments.length - 1 ? 'file' : 'directory';
      const previous = prefixes.get(folded);
      if (previous && (previous.spelling !== spelling || previous.kind !== kind)) throw new Error();
      prefixes.set(folded, { spelling, kind });
    }
  }
}

/** Assemble pinned candidate bytes; absence here does not authorize deletion. */
export function stagingInventory(root, commit, before, manifest, bytes, revision, pin, expected, payload) {
  try {
    planPinned(before.managed, manifest, bytes, revision, pin, expected, payload);
    const catalog = JSON.parse(bytes.toString('utf8'));
    const next = [
      ...assemblePayload(manifest, catalog, expected, payload)
        .map(({ path, bytes }) => ({ path, mode: '100644', bytes })),
      planManifest(before.manifest, manifest, catalog).after,
      planSuite(root, commit, before.suite).after,
    ].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    const old = [...before.managed, ...(before.manifest === null ? [] : [before.manifest]), before.suite];
    planBlobs(old, next);
    validateUnion([...old, ...next]);
    return next;
  } catch {
    throw new Error('Unable to prepare staging inventory');
  }
}
