import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { sameRollbackTree } from '../src/legacy-baseline.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'rollback-tree-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
  };
  const git = (args, input) => fixtureGit(args, { cwd: root, env, input, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  git(['init', '--object-format=sha1', '--quiet']);
  const blob = (bytes) => fixtureBlob(root, git, bytes);
  const tree = (entries = []) => git(['mktree', '-z'], entries.join('\0') + (entries.length ? '\0' : ''));
  const commit = (oid, parent) => git(['commit-tree', oid, ...(parent ? ['-p', parent] : [])], 'fixture\n');
  const remove = (oid) => rmSync(join(root, '.git', 'objects', oid.slice(0, 2), oid.slice(2)));
  return { root, git, blob, tree, commit, remove };
}

function sanitized(fn) {
  let caught;
  assert.throws(fn, (error) => {
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to compare rollback trees');
    assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
    assert.equal(error.stack.includes('PRIVATE-marker'), false);
    caught = error;
    return true;
  });
  return caught;
}

function snapshot(root) {
  const files = {};
  const visit = (directory, prefix = '') => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) visit(join(directory, entry.name), name + '/');
      else files[name] = readFileSync(join(directory, entry.name)).toString('base64');
    }
  };
  visit(root);
  return files;
}

test('same commit and edit then revert compare equal, unrelated bytes and executable modes differ', (t) => {
  const f = fixture(t);
  const blob = f.blob('application');
  const tree = f.tree([`100644 blob ${blob}\tapp`]);
  const baseline = f.commit(tree);
  const edited = f.commit(f.tree([`100644 blob ${f.blob('edited')}\tapp`]), baseline);
  const restored = f.commit(tree, edited);
  assert.notEqual(restored, baseline);
  assert.equal(sameRollbackTree(f.root, baseline, baseline), true);
  assert.equal(sameRollbackTree(f.root, baseline, restored), true);
  assert.equal(sameRollbackTree(f.root, baseline, edited), false);
  const unrelated = f.commit(f.tree([`100644 blob ${blob}\tapp`, `100644 blob ${blob}\tunrelated`]));
  const executable = f.commit(f.tree([`100755 blob ${blob}\tapp`]));
  for (const changed of [unrelated, executable]) {
    assert.equal(sameRollbackTree(f.root, baseline, changed), false);
    assert.equal(sameRollbackTree(f.root, changed, baseline), false);
  }
});

test('manifest, vendor, locks and nested object validity are independent of tree identity', (t) => {
  const f = fixture(t);
  const malformed = f.blob('{ PRIVATE-marker');
  const vendor = f.tree([`100644 blob ${malformed}\tbase.SHA256SUMS`]);
  for (const entries of [
    [`100644 blob ${malformed}\t.standards.json`, `040000 tree ${vendor}\t.standards`],
    [`120000 blob ${malformed}\t.standards.json`, `100644 blob ${malformed}\t.standards`],
    [],
  ]) {
    const tree = f.tree(entries);
    const first = f.commit(tree);
    assert.equal(sameRollbackTree(f.root, first, f.commit(tree, first)), true);
  }
  const first = f.commit(f.tree([`040000 tree ${vendor}\t.standards`]));
  f.remove(vendor);
  f.remove(malformed);
  assert.equal(sameRollbackTree(f.root, first, first), true);
});

test('ignores checkout bytes, replacement refs and inherited Git overrides without writes', (t) => {
  const f = fixture(t);
  const first = f.commit(f.tree());
  const changed = f.commit(f.tree([`100644 blob ${f.blob('changed')}\tapp`]));
  const restored = f.commit(f.tree(), changed);
  f.git(['update-ref', 'HEAD', changed]);
  f.git(['read-tree', changed]);
  f.git(['replace', first, changed]);
  writeFileSync(join(f.root, 'app'), 'dirty PRIVATE-marker');
  const before = snapshot(f.root);
  const overrides = { GIT_DIR: '/PRIVATE-marker', GIT_WORK_TREE: '/PRIVATE-marker',
    GIT_OBJECT_DIRECTORY: '/PRIVATE-marker', GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.bare', GIT_CONFIG_VALUE_0: 'true' };
  const saved = { ...process.env };
  try {
    Object.assign(process.env, overrides);
    assert.equal(sameRollbackTree(f.root, first, restored), true);
    assert.equal(sameRollbackTree(f.root, first, changed), false);
  } finally {
    for (const key of Object.keys(overrides)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
  assert.deepEqual(snapshot(f.root), before);
});

test('invalid identical pins and failures on either pin yield fresh redacted Errors', (t) => {
  const f = fixture(t);
  const tree = f.tree();
  const valid = f.commit(tree);
  const blob = f.blob('PRIVATE-marker');
  const invalid = [undefined, null, 42, new String(valid), 'HEAD', valid.slice(0, 12),
    valid.toUpperCase(), valid + '\n', valid + '^{}', '0'.repeat(40), blob, tree];
  for (const pin of invalid) {
    sanitized(() => sameRollbackTree(f.root, pin, pin));
    sanitized(() => sameRollbackTree(f.root, valid, pin));
    sanitized(() => sameRollbackTree(f.root, pin, valid));
  }
  for (const root of [null, {}, '.', join(f.root, 'PRIVATE-marker')]) {
    sanitized(() => sameRollbackTree(root, valid, valid));
  }
  assert.notEqual(sanitized(() => sameRollbackTree(f.root, 'HEAD', 'HEAD')),
    sanitized(() => sameRollbackTree(f.root, 'HEAD', 'HEAD')));
});

test('requires successful bounded commit and root tree reads for both pins', (t) => {
  const f = fixture(t);
  const valid = f.commit(f.tree());
  const missingTree = f.tree([`100644 blob ${f.blob('content')}\tfile`]);
  const broken = f.commit(missingTree);
  f.remove(missingTree);
  for (const [a, b] of [[broken, broken], [valid, broken], [broken, valid]]) {
    sanitized(() => sameRollbackTree(f.root, a, b));
  }
  const largeCommit = f.git(['commit-tree', f.tree()], 'x'.repeat(4 * 1024 * 1024));
  sanitized(() => sameRollbackTree(f.root, valid, largeCommit));
  const blob = f.blob('small');
  const wideTree = f.tree(Array.from({ length: 28000 }, (_, i) =>
    `100644 blob ${blob}\t${String(i).padStart(5, '0')}${'x'.repeat(100)}`));
  const wide = f.commit(wideTree);
  sanitized(() => sameRollbackTree(f.root, wide, wide));
});
