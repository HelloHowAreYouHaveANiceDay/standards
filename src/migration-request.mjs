import { TextDecoder } from 'node:util';
import { revalidateDryRun } from './revalidate-dry-run.mjs';

const limit = 16777216;
const fields = ['evidence', 'commit', 'paths', 'manifest', 'catalog', 'revision',
  'pin', 'expected', 'payload', 'prior', 'targetPolicy'];

function exactKeys(value, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) {
    throw new Error();
  }
}

function base64(value) {
  if (typeof value !== 'string') throw new Error();
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) throw new Error();
  return bytes;
}

/** Decode the canonical CLI wire format without applying semantic validation. */
export function decodeMigrationRequest(input) {
  try {
    if (!Buffer.isBuffer(input) || input.length > limit) throw new Error();
    // Preserve a BOM so that the exact serialization check cannot silently discard it.
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
      .decode(input);
    const request = JSON.parse(text);
    const serialized = JSON.stringify(request);
    // This also rejects duplicate keys, alternate escapes and noncanonical numbers.
    if (text !== serialized && text !== `${serialized}\n`) throw new Error();
    exactKeys(request, fields);
    if (!Array.isArray(request.payload)) throw new Error();
    request.catalog = base64(request.catalog);
    request.payload = request.payload.map((entry) => {
      exactKeys(entry, ['path', 'bytes']);
      entry.bytes = base64(entry.bytes);
      return entry;
    });
    return request;
  } catch {
    throw new Error('Invalid migration request');
  }
}

/** Revalidate a captured review using the same request interpretation as preview. */
export function revalidateMigrationRequest(stdout, input, root) {
  try {
    const r = decodeMigrationRequest(input);
    return revalidateDryRun(stdout, r.evidence, root, r.commit, r.paths, r.manifest,
      r.catalog, r.revision, r.pin, r.expected, r.payload, r.prior, r.targetPolicy);
  } catch {
    throw new Error('Unable to revalidate dry run');
  }
}
