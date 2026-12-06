// A newer ci-local release must not remove the policy shipped in 1.7.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KIT_ROOT, SYNC, makeFollower, node } from './helpers.mjs';

test('ci-local 1.7.1 -> 1.8.0 upgrade retains the current worker policy and its lock entry', () => {
  const repo = makeFollower();
  const policy = '.standards/ci-local/RULES.md';
  const source = fs.readFileSync(path.join(KIT_ROOT, 'src/profiles/ci-local', policy));
  let r = node([SYNC, 'init', 'base@1.0.1', 'ci-local@1.7.1', '--kit', KIT_ROOT], { cwd: repo });
  assert.equal(r.code, 0, r.out);
  assert.ok(fs.readFileSync(path.join(repo, policy)).equals(source), '1.7.1 installs the current policy');
  r = node([SYNC, 'bump', 'ci-local', '--kit', KIT_ROOT], { cwd: repo });
  assert.equal(r.code, 0, r.out);
  assert.equal(JSON.parse(fs.readFileSync(path.join(repo, '.standards.json'))).profiles['ci-local'], '1.8.0');
  assert.ok(fs.existsSync(path.join(repo, policy)), 'upgrading must not delete RULES.md');
  assert.ok(fs.readFileSync(path.join(repo, policy)).equals(source), 'upgrading retains current source policy bytes');
  assert.match(fs.readFileSync(path.join(repo, '.standards/ci-local.SHA256SUMS'), 'utf8'), /  \.standards\/ci-local\/RULES\.md\n/);
});
