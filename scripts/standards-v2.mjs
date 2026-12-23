#!/usr/bin/env node
import { TextDecoder } from 'node:util';
import { reviewEnforcement } from '../src/review-enforcement.mjs';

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

// This module is a standalone entry point, including when invoked through a symlink.
try {
  if (process.argv.length !== 4 || process.argv[2] !== 'migrate' || process.argv[3] !== '--dry-run') {
    throw new Error();
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > limit) throw new Error();
    chunks.push(chunk);
  }
  // Preserve a BOM so that the exact serialization check cannot silently discard it.
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
    .decode(Buffer.concat(chunks, size));
  const request = JSON.parse(text);
  const serialized = JSON.stringify(request);
  // This also rejects duplicate keys, alternate escapes and noncanonical numbers.
  if (text !== serialized && text !== `${serialized}\n`) throw new Error();
  exactKeys(request, fields);
  if (!Array.isArray(request.payload)) throw new Error();
  const catalog = base64(request.catalog);
  const payload = request.payload.map((entry) => {
    exactKeys(entry, ['path', 'bytes']);
    return { path: entry.path, bytes: base64(entry.bytes) };
  });
  const result = reviewEnforcement(request.evidence, process.cwd(), request.commit,
    request.paths, request.manifest, catalog, request.revision, request.pin,
    request.expected, payload, request.prior, request.targetPolicy);
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch {
  process.stderr.write('Unable to preview migration\n');
  process.exitCode = 1;
}
