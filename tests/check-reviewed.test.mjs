import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { checkReviewed, checkStaged } from '../src/check-staged.mjs';
import { matchesStagedScope } from '../src/legacy-baseline.mjs';
import { previewSuite } from '../src/preview-suite.mjs';
import { compareSuite } from '../src/compare-suite.mjs';
import { compareSigners } from '../src/compare-signers.mjs';
import { checkPreservation } from '../src/check-preservation.mjs';

const suite = { schema: 'ci-local/1', os_required: 'any', suites: [
  { id: 'test', required: true, run: ['echo fixture'] },
] };
const signer = 'person namespaces="ci-result@hhay" valid-before="20300101" ssh-ed25519 fixture\n';

function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), 'check-reviewed-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  const git = (args, input) => fixtureGit(args, { cwd: root, env, input,
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  git(['init', '--quiet', '--object-format=sha1']);
  const tree = (entries) => git(['mktree', '-z'], entries.map(
    ([name, oid, mode = '100644', type = 'blob']) => `${mode} ${type} ${oid}\t${name}\0`).join(''));
  const pin = (changes = {}) => {
    const files = { 'ci/suites.json': JSON.stringify(suite),
      '.standards/ci-local/allowed_signers.org': signer,
      'AGENTS.md': 'PRIVATE guidance\n', custom: 'PRIVATE custom\n', ...changes };
    const entries = {};
    for (const [path, bytes] of Object.entries(files)) {
      if (bytes === undefined) continue;
      const parts = path.split('/');
      let directory = entries;
      for (const part of parts.slice(0, -1)) directory = directory[part] ??= {};
      directory[parts.at(-1)] = fixtureBlob(root, git, bytes);
    }
    const build = (directory) => tree(Object.entries(directory).map(([name, value]) =>
      typeof value === 'string' ? [name, value] : [name, build(value), '040000', 'tree']));
    return git(['commit-tree', build(entries)], 'fixture\n');
  };
  const before = pin();
  const manifest = previewSuite(root, before).manifest;
  assert.ok(manifest, 'fixture suite must have a valid preview');
  const staged = (changes = {}) => pin({ 'ci/suites.json': JSON.stringify(manifest), ...changes });
  const side = (bytes) => ({ mode: '100644', oid: fixtureBlob(root, git, bytes) });
  // Build the reviewed plan from the baseline and intended transform, not the candidate.
  const plan = [{ path: 'ci/suites.json', before: side(JSON.stringify(suite)),
    after: side(JSON.stringify(manifest)) }];
  return { root, git, pin, before, manifest, staged, side, plan };
}

function check(f, after, paths, plan, status, scope, stagedStatus) {
  const staged = checkStaged(f.root, f.before, after, paths);
  const result = checkReviewed(f.root, f.before, after, paths, plan);
  assert.deepEqual(result, {
    status, scope: matchesStagedScope(f.root, f.before, after, plan), staged,
  });
  assert.equal(result.scope, scope);
  assert.equal(result.staged.status, stagedStatus);
  // The existing API still exposes all of its original evidence and no extra keys.
  assert.deepEqual(staged, {
    status: stagedStatus,
    suite: compareSuite(f.root, f.before, after),
    signers: compareSigners(f.root, f.before, after),
    preservation: checkPreservation(f.root, f.before, after, paths),
  });
  return result;
}

test('matches a reviewed required suite insertion with complete preservation evidence', (t) => {
  const f = fixture(t);
  const paths = Object.freeze(['custom', 'AGENTS.md']);
  const plan = Object.freeze(f.plan.map((record) => Object.freeze({ ...record,
    before: Object.freeze(record.before), after: Object.freeze(record.after) })));
  const original = structuredClone(plan);
  const result = check(f, f.staged(), paths, plan, 'matched', true, 'matched');
  assert.equal(result.staged.suite.status, 'matched');
  assert.equal(result.staged.signers.status, 'unchanged');
  assert.equal(result.staged.preservation.status, 'preserved');
  assert.deepEqual(plan, original);
  assert.deepEqual(paths, ['custom', 'AGENTS.md']);
});

test('an extra unrelated change fails only scope against the reviewed insertion', (t) => {
  const f = fixture(t);
  check(f, f.staged({ 'unrelated.js': 'unreviewed code\n' }), ['custom'], f.plan,
    'review', false, 'matched');
});

test('an exact plan covering a signer change still requires preservation review', (t) => {
  const f = fixture(t);
  const changed = signer.replace('person', 'other');
  const plan = [...f.plan, { path: '.standards/ci-local/allowed_signers.org',
    before: f.side(signer), after: f.side(changed) }];
  const result = check(f, f.staged({ '.standards/ci-local/allowed_signers.org': changed }),
    ['custom'], plan, 'review', true, 'review');
  assert.equal(result.staged.signers.status, 'changed');
});

test('both mismatches retain the full staged evidence', (t) => {
  const f = fixture(t);
  const result = check(f, f.staged({ custom: 'changed custom\n' }), ['custom'], f.plan,
    'review', false, 'review');
  assert.equal(result.staged.preservation.status, 'review');
});

test('empty plans and missing evidence keep helper semantics', (t) => {
  const f = fixture(t);
  const after = f.staged();
  assert.deepEqual(checkReviewed(f.root, after, after, ['custom'], []), {
    status: 'matched', scope: true, staged: checkStaged(f.root, after, after, ['custom']),
  });
  check(f, f.staged(), ['absent'], f.plan, 'review', true, 'review');
  check(f, after, [], [], 'review', false, 'matched');
});

test('helper errors are fresh plain generic errors even when the other check mismatches', (t) => {
  const f = fixture(t);
  const drift = f.staged({ custom: 'PRIVATE-marker changed\n' });
  assert.equal(checkStaged(f.root, f.before, drift, ['custom']).status, 'review');
  const extra = f.staged({ unrelated: 'extra' });
  assert.equal(matchesStagedScope(f.root, f.before, extra, f.plan), false);
  const cases = [
    [f.root, f.before, drift, ['custom'], null],
    [f.root, f.before, drift, ['custom'], [{ path: 'PRIVATE-marker' }]],
    [f.root, f.before, extra, ['../PRIVATE-marker'], f.plan],
    [f.root, 'HEAD', extra, [], f.plan],
    [f.root, f.before, '0'.repeat(40), [], f.plan],
    [null, f.before, extra, [], f.plan],
  ];
  let previous;
  for (const args of [...cases, ...cases]) {
    assert.throws(() => checkReviewed(...args), (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to check reviewed migration');
      assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
      assert.equal(error.stack.includes('PRIVATE-marker'), false);
      assert.notEqual(error, previous);
      previous = error;
      return true;
    });
  }
  assert.throws(() => checkStaged(f.root, f.before, extra, ['../PRIVATE-marker']),
    { message: 'Unable to check staged preservation' });
});
