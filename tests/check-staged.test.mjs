import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { checkStaged } from '../src/check-staged.mjs';
import { compareSuite } from '../src/compare-suite.mjs';
import { compareSigners } from '../src/compare-signers.mjs';
import { checkPreservation } from '../src/check-preservation.mjs';
import { previewSuite } from '../src/preview-suite.mjs';

const suite = { schema: 'ci-local/1', os_required: 'any', suites: [
  { id: 'test', required: true, run: ['echo fixture'] },
] };
const signer = 'person namespaces="ci-result@hhay" valid-before="20300101" ssh-ed25519 fixture\n';

function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), 'check-staged-fixture-'));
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
  return { root, git, pin, before, manifest, staged };
}

function check(f, before, after, paths, statuses) {
  const result = checkStaged(f.root, before, after, paths);
  assert.deepEqual(result, {
    status: statuses[0],
    suite: compareSuite(f.root, before, after),
    signers: compareSigners(f.root, before, after),
    preservation: checkPreservation(f.root, before, after, paths),
  });
  assert.deepEqual([result.status, result.suite.status, result.signers.status,
    result.preservation.status], statuses);
  return result;
}

test('matches the suite transform with signer, custom and guidance preservation, including same pins', (t) => {
  const f = fixture(t);
  const after = f.staged();
  const paths = Object.freeze(['custom', 'AGENTS.md']);
  check(f, f.before, after, paths, ['matched', 'matched', 'unchanged', 'preserved']);
  check(f, after, after, paths, ['matched', 'matched', 'unchanged', 'preserved']);
  assert.deepEqual(paths, ['custom', 'AGENTS.md']);
  check(f, f.before, after, [], ['matched', 'matched', 'unchanged', 'preserved']);
});

test('retains complete results for isolated and simultaneous drift', (t) => {
  const f = fixture(t);
  const changedSuite = structuredClone(f.manifest);
  changedSuite.suites.at(-1).run = ['echo changed'];
  const cases = [
    [{ 'ci/suites.json': JSON.stringify(changedSuite) }, 'changed', 'unchanged', 'preserved'],
    [{ '.standards/ci-local/allowed_signers.org': signer.replace('person', 'other') },
      'matched', 'changed', 'preserved'],
    [{ custom: 'PRIVATE changed' }, 'matched', 'unchanged', 'review'],
    [{ 'AGENTS.md': 'PRIVATE changed guidance' }, 'matched', 'unchanged', 'review'],
    [{ 'ci/suites.json': JSON.stringify(changedSuite),
      '.standards/ci-local/allowed_signers.org': signer.replace('person', 'other'),
      custom: 'PRIVATE changed', 'AGENTS.md': 'PRIVATE changed guidance' },
    'changed', 'changed', 'review'],
  ];
  for (const [changes, ...statuses] of cases) {
    check(f, f.before, f.staged(changes), ['custom'], ['review', ...statuses]);
  }
});

test('missing evidence requires review without dropping other results', (t) => {
  const f = fixture(t);
  for (const [changes, paths, statuses] of [
    [{ 'ci/suites.json': undefined }, ['custom'], ['review', 'unchanged', 'preserved']],
    [{ '.standards/ci-local/allowed_signers.org': undefined }, ['custom'],
      ['matched', 'review', 'preserved']],
    [{ custom: undefined }, ['custom'], ['matched', 'unchanged', 'review']],
    [{ 'AGENTS.md': undefined }, ['custom'], ['matched', 'unchanged', 'review']],
    [{}, ['absent'], ['matched', 'unchanged', 'review']],
  ]) check(f, f.before, f.staged(changes), paths, ['review', ...statuses]);
  const empty = f.pin({ 'ci/suites.json': undefined,
    '.standards/ci-local/allowed_signers.org': undefined, 'AGENTS.md': undefined, custom: undefined });
  check(f, empty, empty, [], ['review', 'review', 'review', 'review']);
});

function snapshot(root) {
  const files = {};
  const visit = (directory, prefix = '') => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (entry.isDirectory()) visit(join(directory, entry.name), path + '/');
      else files[path] = readFileSync(join(directory, entry.name)).toString('base64');
    }
  };
  visit(root);
  return files;
}

test('uses only pinned evidence and leaves repository, index and working files untouched', (t) => {
  const f = fixture(t);
  const after = f.staged();
  const newer = f.pin({ 'ci/suites.json': '{' });
  f.git(['update-ref', 'HEAD', newer]);
  f.git(['read-tree', newer]);
  mkdirSync(join(f.root, 'ci'));
  writeFileSync(join(f.root, 'ci/suites.json'), 'PRIVATE dirty suite');
  const files = snapshot(f.root);
  check(f, f.before, after, ['custom'], ['matched', 'matched', 'unchanged', 'preserved']);
  assert.deepEqual(snapshot(f.root), files);
});

test('failures throw fresh plain exact redacted errors, including invalid paths after review', (t) => {
  const f = fixture(t);
  const after = f.staged();
  const review = f.pin({ 'ci/suites.json': '{' });
  const cases = [];
  for (const pin of [undefined, null, {}, 'HEAD', 'PRIVATE invalid pin', '0'.repeat(40)]) {
    cases.push([f.root, pin, after, []], [f.root, f.before, pin, []],
      [f.root, review, pin, []]);
  }
  for (const paths of [undefined, null, {}, 'custom', ['../PRIVATE'], ['custom', 'custom'],
    [''], ['/private'], new Array(1)]) {
    cases.push([f.root, f.before, after, paths], [f.root, review, after, paths]);
  }
  cases.push([null, f.before, after, []], ['PRIVATE invalid root', f.before, after, []]);
  const files = snapshot(f.root);
  let previous;
  for (const args of cases) {
    assert.throws(() => checkStaged(...args), (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to check staged preservation');
      assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
      assert.deepEqual(Object.getOwnPropertySymbols(error), []);
      assert.notEqual(error, previous);
      previous = error;
      return true;
    });
  }
  assert.deepEqual(snapshot(f.root), files);
});
