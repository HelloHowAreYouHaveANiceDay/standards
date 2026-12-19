// Self-adoption is distinct from publishing a profile: standards must run the released verifier too.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { KIT_ROOT } from './helpers.mjs';

test('standards self-adopts ci-local 1.8.0 byte-for-byte with the released checksum lock', () => {
  const release = path.join(KIT_ROOT, 'profiles/ci-local/1.8.0');
  const read = (root, file) => fs.readFileSync(path.join(root, file));
  const sums = read(release, 'SHA256SUMS');
  assert.deepEqual(read(KIT_ROOT, '.standards/ci-local.SHA256SUMS'), sums);
  for (const line of sums.toString().trim().split('\n')) {
    const [sha, file] = line.split('  ');
    const installed = read(KIT_ROOT, file);
    assert.equal(crypto.createHash('sha256').update(installed).digest('hex'), sha, file);
    assert.deepEqual(installed, read(release, file), file);
  }
  assert.equal(JSON.parse(read(KIT_ROOT, 'ci/suites.json')).os_required, 'any');
});
