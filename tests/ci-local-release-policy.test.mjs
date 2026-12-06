// A newer ci-local release must not remove the policy shipped in 1.7.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SYNC, makeFollower, makeKit, realProfileFiles, writeProfile, node } from './helpers.mjs';

test('ci-local 1.7.1 -> 1.8.0 upgrade retains the shipped worker policy and its lock entry', () => {
  const repo = makeFollower();
  const policy = '.standards/ci-local/RULES.md';
  const previous = realProfileFiles('ci-local', '1.7.1');
  // Only these real versions participate, so a future release does not change this regression's target.
  const kit = makeKit((k) => {
    writeProfile(k, 'ci-local', '1.7.1', previous);
    writeProfile(k, 'ci-local', '1.8.0', realProfileFiles('ci-local', '1.8.0'));
  });
  let r = node([SYNC, 'init', 'base@1.0.1', 'ci-local@1.7.1', '--kit', kit], { cwd: repo });
  assert.equal(r.code, 0, r.out);
  assert.ok(fs.readFileSync(path.join(repo, policy)).equals(previous[policy]), '1.7.1 installs its policy');
  r = node([SYNC, 'bump', 'ci-local', '--kit', kit], { cwd: repo });
  assert.equal(r.code, 0, r.out);
  assert.equal(JSON.parse(fs.readFileSync(path.join(repo, '.standards.json'))).profiles['ci-local'], '1.8.0');
  assert.ok(fs.existsSync(path.join(repo, policy)), 'upgrading must not delete RULES.md');
  assert.ok(fs.readFileSync(path.join(repo, policy)).equals(previous[policy]), 'upgrading retains shipped policy bytes');
  assert.match(fs.readFileSync(path.join(repo, '.standards/ci-local.SHA256SUMS'), 'utf8'), /  \.standards\/ci-local\/RULES\.md\n/);
});
