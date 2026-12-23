#!/usr/bin/env node
import { decodeMigrationRequest } from '../src/migration-request.mjs';
import { reviewEnforcement } from '../src/review-enforcement.mjs';

const limit = 16777216;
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
  const request = decodeMigrationRequest(Buffer.concat(chunks, size));
  const result = reviewEnforcement(request.evidence, process.cwd(), request.commit,
    request.paths, request.manifest, request.catalog, request.revision, request.pin,
    request.expected, request.payload, request.prior, request.targetPolicy);
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch {
  process.stderr.write('Unable to preview migration\n');
  process.exitCode = 1;
}
