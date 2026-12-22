import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureInputs } from '../src/legacy-baseline.mjs';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';

function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), 'capture-inputs-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' };
  const git = (args, input) => fixtureGit(args, { cwd: root, env, input, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  git(['init', '--quiet', '--object-format=sha1']);
  const blob = (bytes) => fixtureBlob(root, git, bytes);
  const tree = (entries = []) => git(['mktree', '-z'], entries.join('\0') + (entries.length ? '\0' : ''));
  const regular = (name, bytes = '', mode = '100644') => `${mode} blob ${blob(bytes)}\t${name}`;
  const dir = (name, entries) => `040000 tree ${tree(entries)}\t${name}`;
  const suite = dir('ci', [regular('suites.json', Buffer.from([255, 0, 10])), regular('ignored', 'target', '120000')]);
  const commit = (entries = [suite]) => git(['commit-tree', tree(entries)], 'fixture\n');
  return { root, git, blob, tree, regular, dir, suite, commit };
}
function refused(fn) {
  let caught;
  assert.throws(fn, (error) => {
    caught = error;
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to capture migration inputs');
    assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
    assert.equal(error.stack.includes('PRIVATE'), false);
    return true;
  });
  return caught;
}

test('absent optional inputs, exact case selection and unrelated symlinks', (t) => {
  const f = fixture(t);
  const commit = f.commit([f.suite, f.regular('.Standards', 'target', '120000'),
    f.regular('.Standards.json'), f.regular('unrelated', 'target', '120000')]);
  assert.deepEqual(captureInputs(f.root, commit), { managed: [], manifest: null,
    suite: { path: 'ci/suites.json', mode: '100644', bytes: Buffer.from([255, 0, 10]) } });
});

test('complete recursive raw blobs and modes stay pinned after index and worktree changes', (t) => {
  const f = fixture(t);
  const binary = Buffer.from([0, 255, 128, 13, 10]);
  const commit = f.commit([f.suite, f.regular('.standards.json', 'not JSON', '100755'),
    f.dir('.standards', [f.regular('z.SHA256SUMS', 'not a lock'),
      f.dir('nested', [f.regular('unknown', binary, '100755')]), f.regular('A', '')])]);
  const expected = { managed: [
    { path: '.standards/A', mode: '100644', bytes: Buffer.alloc(0) },
    { path: '.standards/nested/unknown', mode: '100755', bytes: binary },
    { path: '.standards/z.SHA256SUMS', mode: '100644', bytes: Buffer.from('not a lock') },
  ], manifest: { path: '.standards.json', mode: '100755', bytes: Buffer.from('not JSON') },
  suite: { path: 'ci/suites.json', mode: '100644', bytes: Buffer.from([255, 0, 10]) } };
  assert.deepEqual(captureInputs(f.root, commit), expected);
  f.git(['read-tree', f.commit()]);
  mkdirSync(join(f.root, '.standards'));
  writeFileSync(join(f.root, '.standards', 'dirty'), 'PRIVATE');
  writeFileSync(join(f.root, '.standards.json'), 'PRIVATE');
  const result = captureInputs(f.root, commit);
  result.managed[1].bytes.fill(42);
  result.manifest.path = 'changed';
  assert.deepEqual(captureInputs(f.root, commit), expected);
});

test('required suite and selected types, unsafe names and empty subtrees fail closed', (t) => {
  const f = fixture(t);
  const badTrees = [[], [f.dir('ci', [f.regular('Suites.json')])], [f.regular('ci')],
    [f.dir('ci', [f.regular('suites.json', 'target', '120000')])],
    [f.suite, f.regular('.standards.json', 'target', '120000')],
    [f.suite, f.dir('.standards.json', [])], [f.suite, f.regular('.standards')],
    [f.suite, f.dir('.standards', [])], [f.suite, f.dir('.standards', [f.dir('empty', [])])]];
  for (const name of ['a b', 'a\\b', 'a\nb', 'café', '.git']) {
    badTrees.push([f.suite, f.dir('.standards', [f.regular(name)])]);
  }
  badTrees.push([f.suite, f.dir('.standards', [f.regular('link', 'target', '120000')])]);
  const seed = f.commit();
  badTrees.push([f.suite, f.dir('.standards', [`160000 commit ${seed}\tmodule`])]);
  for (const entries of badTrees) refused(() => captureInputs(f.root, f.commit(entries)));
});

test('selected file count and vendor depth limits are inclusive', (t) => {
  const f = fixture(t);
  const oid = f.blob('');
  const files = Array.from({ length: 511 }, (_, i) => `100644 blob ${oid}\tf${i}`);
  const make = (entries) => f.commit([f.suite, f.dir('.standards', entries)]);
  assert.equal(captureInputs(f.root, make(files)).managed.length, 511);
  refused(() => captureInputs(f.root, make([...files, `100644 blob ${oid}\textra`])));
  refused(() => captureInputs(f.root, f.commit([f.suite, f.regular('.standards.json'), f.dir('.standards', files)])));
  let nested = [f.regular('leaf')];
  for (let i = 0; i < 30; i++) nested = [f.dir('d', nested)];
  assert.equal(captureInputs(f.root, make(nested)).managed[0].path.split('/').length, 32);
  refused(() => captureInputs(f.root, make([f.dir('d', nested)])));
});

test('duplicate selected names are refused at each selected tree level', (t) => {
  const f = fixture(t);
  const manifest = f.regular('.standards.json');
  const vendor = f.dir('.standards', [f.regular('file')]);
  const suite = f.regular('suites.json');
  const leaf = f.regular('same');
  for (const entries of [
    [f.suite, manifest, manifest], [f.suite, vendor, vendor], [f.suite, f.suite],
    [f.dir('ci', [suite, suite])], [f.suite, f.dir('.standards', [leaf, leaf])],
  ]) refused(() => captureInputs(f.root, f.commit(entries)));
});

test('total selected bytes and existing per-command bound refuse overflow', (t) => {
  const f = fixture(t);
  const oid = f.blob(Buffer.alloc(2 * 1024 * 1024));
  const entries = Array.from({ length: 8 }, (_, i) => `100644 blob ${oid}\tf${i}`);
  // The three suite bytes count toward the total.
  refused(() => captureInputs(f.root, f.commit([f.suite, f.dir('.standards', entries)])));
  const emptySuite = f.dir('ci', [f.regular('suites.json')]);
  assert.equal(captureInputs(f.root, f.commit([emptySuite, f.dir('.standards', entries)])).managed.length, 8);
  refused(() => captureInputs(f.root, f.commit([f.suite, f.regular('.standards.json', Buffer.alloc(4 * 1024 * 1024))])));
});

test('bad commits and missing selected objects return fresh redacted errors', (t) => {
  const f = fixture(t);
  const first = refused(() => captureInputs(f.root, 'PRIVATE'));
  assert.notEqual(first, refused(() => captureInputs(f.root, 'PRIVATE')));
  for (const id of ['0'.repeat(40), f.blob('PRIVATE'), 'HEAD']) refused(() => captureInputs(f.root, id));
  const oid = f.blob('PRIVATE selected bytes');
  const commit = f.commit([f.suite, `100644 blob ${oid}\t.standards.json`]);
  rmSync(join(f.root, '.git', 'objects', oid.slice(0, 2), oid.slice(2)));
  refused(() => captureInputs(f.root, commit));
});
