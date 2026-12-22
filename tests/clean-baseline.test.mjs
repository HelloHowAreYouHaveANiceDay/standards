import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireCleanBaseline } from '../src/legacy-baseline.mjs';
import { fixtureGit } from './legacy-fixture-git.mjs';

function fixture(t, empty = false) {
  const root = mkdtempSync(join(process.cwd(), 'clean-baseline-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' };
  const git = (args, input) => fixtureGit(args, { cwd: root, env, input, encoding: 'utf8' });
  git(['init', '--quiet', '--object-format=sha1']);
  if (!empty) {
    writeFileSync(join(root, 'tracked'), 'original\n');
    writeFileSync(join(root, '.gitignore'), 'ignored\n');
    git(['add', '--', 'tracked', '.gitignore']);
  }
  const tree = git(['write-tree']);
  const commit = git(['commit-tree', tree], 'fixture\n');
  git(['update-ref', 'HEAD', commit]);
  return { root, git, tree, commit };
}

function refused(fn) {
  let caught;
  assert.throws(fn, (error) => {
    caught = error;
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Clean migration baseline required');
    assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
    assert.equal(error.stack.includes('PRIVATE'), false);
    return true;
  });
  return caught;
}

test('pristine branch, detached HEAD and empty tree succeed without changing index bytes', (t) => {
  for (const empty of [false, true]) {
    const f = fixture(t, empty);
    const index = readFileSync(join(f.root, '.git', 'index'));
    assert.equal(requireCleanBaseline(f.root, f.commit), true);
    assert.deepEqual(readFileSync(join(f.root, '.git', 'index')), index);
    f.git(['checkout', '--quiet', '--detach', f.commit]);
    const detachedIndex = readFileSync(join(f.root, '.git', 'index'));
    assert.equal(requireCleanBaseline(f.root, f.commit), true);
    assert.deepEqual(readFileSync(join(f.root, '.git', 'index')), detachedIndex);
  }
});

test('a clean checkout at a newer commit rejects the previous pinned commit', (t) => {
  const f = fixture(t);
  const next = f.git(['commit-tree', f.tree, '-p', f.commit], 'next\n');
  f.git(['update-ref', 'HEAD', next]);
  refused(() => requireCleanBaseline(f.root, f.commit));
  assert.equal(requireCleanBaseline(f.root, next), true);
});

for (const kind of ['staged', 'unstaged', 'untracked', 'ignored', 'assume-unchanged', 'skip-worktree']) {
  test(`${kind} local work is rejected and caller files and index bytes are preserved`, (t) => {
    const f = fixture(t);
    const path = join(f.root, kind === 'untracked' ? 'PRIVATE-untracked' : kind === 'ignored' ? 'ignored' : 'tracked');
    if (kind === 'assume-unchanged' || kind === 'skip-worktree') {
      f.git(['update-index', '--' + kind, '--', 'tracked']);
      // Even a clean flagged entry must be refused.
      refused(() => requireCleanBaseline(f.root, f.commit));
    }
    writeFileSync(path, 'PRIVATE local bytes\n');
    if (kind === 'staged') f.git(['add', '--', 'tracked']);
    const before = readFileSync(path);
    const index = readFileSync(join(f.root, '.git', 'index'));
    refused(() => requireCleanBaseline(f.root, f.commit));
    assert.deepEqual(readFileSync(path), before);
    assert.deepEqual(readFileSync(join(f.root, '.git', 'index')), index);
  });
}

test('tracked names with whitespace and Unicode remain opaque', (t) => {
  const f = fixture(t);
  const path = join(f.root, 'PRIVATE \n\t雪');
  writeFileSync(path, 'content');
  f.git(['add', '--all']);
  const commit = f.git(['commit-tree', f.git(['write-tree']), '-p', f.commit], 'opaque\n');
  f.git(['update-ref', 'HEAD', commit]);
  assert.equal(requireCleanBaseline(f.root, commit), true);
  writeFileSync(path, 'changed');
  refused(() => requireCleanBaseline(f.root, commit));
});

test('non-UTF-8 index paths are rejected as missing without changing index bytes', (t) => {
  const f = fixture(t);
  // Git stores opaque path bytes even on filesystems that cannot create them.
  const blob = f.git(['hash-object', '-w', '--stdin'], 'content');
  const name = Buffer.concat([Buffer.from('PRIVATE \n\t'), Buffer.from([255])]);
  f.git(['update-index', '-z', '--index-info'], Buffer.concat([
    Buffer.from(`100644 ${blob}\t`), name, Buffer.from([0]),
  ]));
  const commit = f.git(['commit-tree', f.git(['write-tree']), '-p', f.commit], 'opaque\n');
  f.git(['update-ref', 'HEAD', commit]);
  const index = readFileSync(join(f.root, '.git', 'index'));
  refused(() => requireCleanBaseline(f.root, commit));
  assert.deepEqual(readFileSync(join(f.root, '.git', 'index')), index);
});

test('invalid roots, commits and reader failures yield fresh redacted errors', (t) => {
  const f = fixture(t);
  for (const commit of [undefined, null, 1, 'HEAD', 'PRIVATE', f.commit.toUpperCase(),
    f.commit + '\n', '0'.repeat(40), f.tree]) {
    refused(() => requireCleanBaseline(f.root, commit));
  }
  for (const root of [undefined, null, 1, '.', join(f.root, 'PRIVATE-missing'), join(f.root, 'tracked')]) {
    refused(() => requireCleanBaseline(root, f.commit));
  }
  const first = refused(() => requireCleanBaseline(f.root, 'PRIVATE'));
  assert.notEqual(first, refused(() => requireCleanBaseline(f.root, 'PRIVATE')));
  writeFileSync(join(f.root, '.git', 'index'), 'PRIVATE invalid index');
  refused(() => requireCleanBaseline(f.root, f.commit));
  assert.equal(readFileSync(join(f.root, '.git', 'index'), 'utf8'), 'PRIVATE invalid index');
});
