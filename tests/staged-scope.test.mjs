import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { matchesStagedScope } from '../src/legacy-baseline.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'staged-scope-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' };
  const git = (args, input) => fixtureGit(args, { cwd: root, env, input, encoding: 'utf8', maxBuffer: 1024 * 1024 });
  git(['init', '--quiet', '--object-format=sha1']);
  const blob = (text) => fixtureBlob(root, git, text);
  const commit = (entries = []) => {
    const tree = git(['mktree', '-z'], entries.length ? Buffer.concat(entries.flatMap(([path, value]) =>
      [Buffer.from(`${value.mode} ${value.mode === '160000' ? 'commit' : 'blob'} ${value.oid}\t`),
        Buffer.isBuffer(path) ? path : Buffer.from(path), Buffer.from([0])])) : '');
    return git(['commit-tree', tree], 'fixture\n');
  };
  const a = { mode: '100644', oid: blob('a') };
  const b = { mode: '100644', oid: blob('b') };
  return { root, git, blob, commit, a, b };
}
const change = (path, before, after) => ({ path, before, after });
function redacted(fn) {
  let caught;
  assert.throws(fn, (error) => {
    caught = error;
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to compare staged scope');
    assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
    assert.equal(error.stack.includes('PRIVATE-marker'), false);
    return true;
  });
  return caught;
}

test('exact unordered add/edit/delete/rename and mode-only delta; index and worktree are irrelevant', (t) => {
  const f = fixture(t);
  const executable = { ...f.a, mode: '100755' };
  const before = f.commit([['edit', f.a], ['delete', f.a], ['old', f.b], ['mode', f.a]]);
  const after = f.commit([['edit', f.b], ['add', f.a], ['new', f.b], ['mode', executable]]);
  const plan = [change('edit', f.a, f.b), change('delete', f.a, null), change('old', f.b, null),
    change('add', null, f.a), change('new', null, f.b), change('mode', f.a, executable)];
  f.git(['update-ref', 'HEAD', before]);
  f.git(['read-tree', '--reset', '-u', before]);
  assert.equal(matchesStagedScope(f.root, before, after, plan), true);
  assert.equal(matchesStagedScope(f.root, before, after, [...plan].reverse()), true);
  f.git(['read-tree', after]);
  writeFileSync(join(f.root, 'edit'), 'PRIVATE-marker dirty worktree');
  writeFileSync(join(f.root, 'untracked'), 'dirty');
  const index = readFileSync(join(f.root, '.git', 'index'));
  assert.equal(matchesStagedScope(f.root, before, after, plan), true);
  assert.deepEqual(readFileSync(join(f.root, '.git', 'index')), index);
  assert.equal(readFileSync(join(f.root, 'edit'), 'utf8'), 'PRIVATE-marker dirty worktree');
  assert.equal(matchesStagedScope(f.root, before, after, plan.slice(1)), false);
  assert.equal(matchesStagedScope(f.root, before, after, [...plan, change('extra', null, f.a)]), false);
  assert.equal(matchesStagedScope(f.root, before, after, plan.map((r) => r.path === 'edit' ? { ...r, after: executable } : r)), false);
  assert.equal(matchesStagedScope(f.root, after, before, plan.map(({ path, before, after }) => change(path, after, before))), true);
});

test('equal trees, unrelated history and unchanged unsupported leaves', (t) => {
  const f = fixture(t);
  const entries = [['link', { ...f.a, mode: '120000' }], ['space name', f.a]];
  const before = f.commit(entries);
  const tree = f.git(['rev-parse', before + '^{tree}']);
  const after = f.git(['commit-tree', tree, '-p', before], 'different commit\n');
  assert.notEqual(before, after);
  assert.equal(matchesStagedScope(f.root, before, after, []), true);
  assert.equal(matchesStagedScope(f.root, before, after, [change('extra', null, f.a)]), false);
  const empty = f.commit();
  assert.equal(matchesStagedScope(f.root, empty, empty, []), true);
});

test('changed unsupported modes and raw path bytes never match an ASCII plan', (t) => {
  const f = fixture(t);
  const empty = f.commit();
  for (const mode of ['120000', '160000']) {
    f.git(['read-tree', '--empty']);
    const oid = mode === '160000' ? empty : f.a.oid;
    f.git(['update-index', '--add', '--cacheinfo', `${mode},${oid},unsupported`]);
    const tree = f.git(['write-tree']);
    const after = f.git(['commit-tree', tree], 'unsupported\n');
    assert.equal(matchesStagedScope(f.root, empty, after, []), false);
    assert.equal(matchesStagedScope(f.root, empty, after, [change('unsupported', null, f.a)]), false);
    assert.equal(matchesStagedScope(f.root, after, empty, []), false);
  }
  for (const path of ['a b', 'a\tb', 'a\nb', 'é', Buffer.from([0xe1]), '.GIT']) {
    const after = f.commit([[path, f.a]]);
    assert.equal(matchesStagedScope(f.root, empty, after, []), false);
    assert.equal(matchesStagedScope(f.root, empty, after, [change('a', null, f.a)]), false);
  }
});

test('nested paths, file/directory transitions and case-sensitive names are exact leaves', (t) => {
  const f = fixture(t);
  const before = f.commit([['dir', f.a], ['A', f.a]]);
  f.git(['read-tree', '--empty']);
  for (const path of ['dir/nested/file.', 'a']) f.git(['update-index', '--add', '--cacheinfo', `100644,${f.b.oid},${path}`]);
  const after = f.git(['commit-tree', f.git(['write-tree'])], 'nested\n');
  const plan = [change('dir', f.a, null), change('dir/nested/file.', null, f.b),
    change('A', f.a, null), change('a', null, f.b)];
  assert.equal(matchesStagedScope(f.root, before, after, plan), true);
  assert.equal(matchesStagedScope(f.root, before, after, plan.slice(1)), false);
  const nullRecord = Object.assign(Object.create(null), plan[0]);
  assert.equal(matchesStagedScope(f.root, before, after, [nullRecord, ...plan.slice(1)]), true);
});

test('malformed dense plans, records, paths and sides throw fresh redacted errors', (t) => {
  const f = fixture(t);
  const commit = f.commit();
  const valid = change('ok', null, f.a);
  const malformed = [null, {}, 'plan', new Array(1), [valid, valid], [null],
    [{ ...valid, extra: true }], [Object.create(valid)], [new String('record')],
    [change('ok', null, null)], [change('ok', f.a, { ...f.a })]];
  for (const path of ['', '/', '/a', 'a/', 'a//b', '.', '..', 'a/../b', 'a/.git/b', '.GiT', 'a b',
    'a\\b', 'a*', 'a\n', 'é', new String('ok')]) malformed.push([change(path, null, f.a)]);
  for (const side of [undefined, {}, 'blob', { ...f.a, extra: 1 }, { ...f.a, mode: 100644 },
    { ...f.a, mode: '120000' }, { ...f.a, oid: '0'.repeat(40) }, { ...f.a, oid: 'A'.repeat(40) },
    { ...f.a, oid: f.a.oid + '\n' }, { ...f.a, oid: new String(f.a.oid) }, Object.create(f.a)]) {
    malformed.push([change('ok', null, side)], [change('ok', side, null)]);
  }
  for (const key of [Symbol('private'), 'hidden']) {
    const record = { ...valid };
    Object.defineProperty(record, key, { value: 1, enumerable: false });
    malformed.push([record]);
  }
  const hidden = { ...valid };
  Object.defineProperty(hidden, 'path', { enumerable: false });
  malformed.push([hidden]);
  for (const plan of malformed) redacted(() => matchesStagedScope(f.root, commit, commit, plan));
  assert.notEqual(redacted(() => matchesStagedScope(f.root, commit, commit, null)),
    redacted(() => matchesStagedScope(f.root, commit, commit, null)));
});

test('bad roots, noncommit objects, missing reads and both invalid commit positions are redacted', (t) => {
  const f = fixture(t);
  const commit = f.commit([['file', f.a]]);
  for (const root of ['.', null, new String(f.root), join(f.root, 'PRIVATE-marker')]) {
    redacted(() => matchesStagedScope(root, commit, commit, []));
  }
  for (const bad of ['HEAD', commit.slice(0, 12), commit.toUpperCase(), commit + '\n',
    '0'.repeat(40), f.a.oid, new String(commit), null]) {
    redacted(() => matchesStagedScope(f.root, bad, commit, []));
    redacted(() => matchesStagedScope(f.root, commit, bad, []));
  }
  const tree = f.git(['rev-parse', commit + '^{tree}']);
  rmSync(join(f.root, '.git', 'objects', tree.slice(0, 2), tree.slice(2)));
  redacted(() => matchesStagedScope(f.root, commit, commit, []));
});
