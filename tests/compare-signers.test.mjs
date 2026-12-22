import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { compareSigners } from '../src/compare-signers.mjs';

const signer = 'person namespaces="ci-result@hhay" valid-before="20300101" ssh-ed25519 deliberately-not-a-key\n';

function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), 'compare-signers-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' };
  const git = (args, input) => fixtureGit(args, {
    cwd: root, env, input, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  git(['init', '--quiet', '--object-format=sha1']);
  const blob = (bytes) => fixtureBlob(root, git, bytes);
  const tree = (entries) => git(['mktree', '-z'], entries.map(
    ([name, oid, mode = '100644', type = 'blob']) => `${mode} ${type} ${oid}\t${name}\0`).join(''));
  const pin = (bytes, mode = '100644', extra = []) => {
    const entries = bytes === undefined ? [] : [['allowed_signers.org',
      mode === '040000' ? tree([]) : blob(bytes), mode, mode === '040000' ? 'tree' : 'blob']];
    const vendor = tree([['ci-local', tree(entries), '040000', 'tree']]);
    return git(['commit-tree', tree([['.standards', vendor, '040000', 'tree'], ...extra])], 'fixture\n');
  };
  return { root, pin, blob };
}

function expectPair(f, left, right, before, after, status) {
  assert.deepEqual(compareSigners(f.root, left, right), { before, after, status });
}

test('identical declarations and equal commits are unchanged; unrelated evidence is ignored', (t) => {
  const f = fixture(t);
  const left = f.pin(signer);
  const right = f.pin(signer, '100644', [['AGENTS.md', f.blob('private guidance')],
    ['.standards.json', f.blob('{')]]);
  expectPair(f, left, right, 'declared', 'declared', 'unchanged');
  expectPair(f, left, left, 'declared', 'declared', 'unchanged');
});

test('replacement, comments, line endings and Git mode changes are changed', (t) => {
  const f = fixture(t);
  const left = f.pin(signer);
  for (const [bytes, mode] of [
    [signer.replace('person', 'other'), '100644'],
    ['# private comment\n' + signer, '100644'],
    [signer.replaceAll('\n', '\r\n'), '100644'],
    [signer, '100755'],
  ]) {
    const right = f.pin(bytes, mode);
    expectPair(f, left, right, 'declared', 'declared', 'changed');
    expectPair(f, right, left, 'declared', 'declared', 'changed');
  }
});

test('every non-declared pair needs review, including equal commits', (t) => {
  const f = fixture(t);
  const cases = [
    [f.pin(signer), 'declared'], [f.pin(), 'missing'],
    [f.pin('target', '120000'), 'wrong-type'], [f.pin('', '040000'), 'wrong-type'],
    ...['', '# only comments\n', 'person ssh-ed25519 x', Buffer.from([255])]
      .map((bytes) => [f.pin(bytes), 'malformed']),
  ];
  for (const [left, before] of cases) {
    for (const [right, after] of cases) {
      expectPair(f, left, right, before, after,
        before === 'declared' && after === 'declared' ? 'unchanged' : 'review');
    }
  }
});

test('invalid arguments and failures in either capture throw fresh redacted Errors', (t) => {
  const f = fixture(t);
  const commit = f.pin(signer);
  const absent = '0'.repeat(40);
  const badEvidence = f.pin(signer, '100644', [['.standards.json', f.blob('secret'), '120000']]);
  let previous;
  for (const args of [
    [], [null, commit, commit], ['.', commit, commit], [join(f.root, 'absent'), commit, commit],
    [f.root, undefined, commit], [f.root, commit, null], [f.root, 'HEAD', commit],
    [f.root, commit, commit + '\n'], [f.root, absent, commit], [f.root, commit, absent],
    [f.root, f.blob('private'), commit], [f.root, badEvidence, commit], [f.root, commit, badEvidence],
  ]) {
    assert.throws(() => compareSigners(...args), (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to compare signer policy');
      assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
      assert.notEqual(error, previous);
      previous = error;
      return true;
    });
  }
});
