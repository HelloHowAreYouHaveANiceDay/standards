import fs from 'node:fs';
import path from 'node:path';
import { assemblePayload } from './assemble-payload.mjs';
import { verifyLock } from './verify-lock.mjs';

/** Stage verified managed bytes in a fresh, caller-owned disposable directory. */
export function stagePayload(parent, manifest, catalog, expected, payload) {
  let child;
  try {
    const files = assemblePayload(manifest, catalog, expected, payload);
    const directories = new Map();
    for (const entry of files) {
      const segments = entry.path.split('/');
      for (const segment of segments) {
        if (segment.toLowerCase() === '.git'
          || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(segment.split('.')[0])) {
          throw new Error();
        }
      }
      for (let i = 1; i < segments.length; i++) {
        const prefix = segments.slice(0, i).join('/');
        const folded = prefix.toLowerCase();
        if (directories.has(folded) && directories.get(folded) !== prefix) throw new Error();
        directories.set(folded, prefix);
      }
    }
    if (typeof parent !== 'string' || !path.isAbsolute(parent)
      || fs.realpathSync.native(parent) !== parent || !fs.statSync(parent).isDirectory()) {
      throw new Error();
    }
    child = fs.mkdtempSync(path.join(parent, 'stage-payload-'));
    for (const directory of directories.values()) {
      fs.mkdirSync(path.join(child, directory), { recursive: true, mode: 0o700 });
    }
    for (const entry of files) {
      fs.writeFileSync(path.join(child, entry.path), entry.bytes, { flag: 'wx', mode: 0o600 });
    }
    if (verifyLock(child, manifest, catalog, expected) !== true) throw new Error();
    return child;
  } catch {
    if (child !== undefined) {
      try {
        fs.rmSync(child, { recursive: true, force: true });
      } catch {
        // Cleanup failure must not expose paths or replace the staging error.
      }
    }
    throw new Error('Unable to stage payload');
  }
}
