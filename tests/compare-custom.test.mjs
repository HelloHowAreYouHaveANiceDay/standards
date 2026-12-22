import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { compareCustom } from '../src/compare-custom.mjs';

function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), 'compare-custom-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' };
  const git = (args, input) => fixtureGit(args, { cwd: root, env, input, encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024 });
  git(['init', '--quiet', '--object-format=sha1']);
  const blob = (bytes) => fixtureBlob(root, git, bytes);
  const tree = (entries) => git(['mktree', '-z'], entries.map(
    ([name, oid, mode = '100644', type = 'blob']) => `${mode} ${type} ${oid}\t${name}\0`).join(''));
  const pin = (entries = []) => git(['commit-tree', tree(entries)], 'fixture\n');
  return { root, git, blob, tree, pin };
}

function snapshot(root) {
  const files = {};
  function visit(dir, prefix = '') {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (entry.isDirectory()) visit(join(dir, entry.name), path + '/');
      else files[path] = readFileSync(join(dir, entry.name)).toString('base64');
    }
  }
  visit(root);
  return files;
}

function failure(fn) {
  assert.throws(fn, (error) => {
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to compare custom files');
    assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
    return true;
  });
}

test('all present transitions compare binary bytes and tree modes at pinned commits', (t) => {
  const f = fixture(t);
  const bytes = Buffer.concat([Buffer.from('PRIVATE_PAYLOAD'), Buffer.from([0, 255, 254, 13, 10])]);
  const changed = Buffer.from(bytes);
  changed[changed.length - 2] = 10;
  const oldOid = f.blob(bytes);
  const newOid = f.blob(changed);
  const before = f.pin(['Z', 'a', 'Both', 'Content'].map((path) => [path, oldOid]));
  const after = f.pin([['Z', oldOid], ['a', oldOid, '100755'],
    ['Both', newOid, '100755'], ['Content', newOid]]);
  const paths = Object.freeze(['a', 'Z', 'Content', 'Both']);
  f.git(['update-ref', 'HEAD', f.pin()]);
  writeFileSync(join(f.root, 'a'), 'PRIVATE dirty worktree');
  const state = snapshot(f.root);
  const result = compareCustom(f.root, before, after, paths);
  assert.deepEqual(result, { files: [
    { path: 'Both', status: 'both' }, { path: 'Content', status: 'content' },
    { path: 'Z', status: 'unchanged' }, { path: 'a', status: 'mode' },
  ] });
  assert.deepEqual(paths, ['a', 'Z', 'Content', 'Both']);
  assert.deepEqual(snapshot(f.root), state);
  const serialized = JSON.stringify(result);
  for (const privateValue of ['PRIVATE_PAYLOAD', oldOid, newOid, before, after, f.root,
    createHash('sha256').update(bytes).digest('hex'), createHash('sha256').update(changed).digest('hex')]) {
    assert.equal(serialized.includes(privateValue), false);
  }
  assert.deepEqual(compareCustom(f.root, before, before, ['Z']),
    { files: [{ path: 'Z', status: 'unchanged' }] });
});

test('missing and wrong-type precedence in every pair of capture statuses', (t) => {
  const f = fixture(t);
  const oid = f.blob('PRIVATE_PAYLOAD');
  const pins = { missing: f.pin(), present: f.pin([['target', oid]]),
    'wrong-type': f.pin([['target', oid, '120000']]) };
  for (const [old, before] of Object.entries(pins)) {
    for (const [next, after] of Object.entries(pins)) {
      const status = old === 'wrong-type' || next === 'wrong-type' ? 'wrong-type'
        : old === 'missing' ? (next === 'missing' ? 'missing' : 'added')
          : next === 'missing' ? 'removed' : 'unchanged';
      assert.deepEqual(compareCustom(f.root, before, after, ['target']),
        { files: [{ path: 'target', status }] }, `${old} to ${next}`);
    }
  }
  const directory = f.tree([['leaf', oid]]);
  for (const entry of [['target', directory, '040000', 'tree'],
    ['target', pins.present, '160000', 'commit'], ['target', oid]]) {
    const pin = f.pin([entry]);
    const path = entry[2] === '040000' ? 'target' : 'target/leaf';
    for (const [before, after] of [[pin, pins.missing], [pins.missing, pin]]) {
      assert.deepEqual(compareCustom(f.root, before, after, [path]),
        { files: [{ path, status: 'wrong-type' }] });
    }
  }
});

test('empty lists still capture both commits and failures expose only the generic error', (t) => {
  const f = fixture(t);
  const pin = f.pin();
  const missing = '0'.repeat(40);
  assert.deepEqual(compareCustom(f.root, pin, pin, Object.freeze([])), { files: [] });
  for (const paths of [[], ['target']]) {
    failure(() => compareCustom(f.root, missing, pin, paths));
    failure(() => compareCustom(f.root, pin, missing, paths));
    const malformed = f.pin([['.standards', f.blob('PRIVATE_PAYLOAD')]]);
    failure(() => compareCustom(f.root, pin, malformed, paths));
  }
  for (const root of [null, '.', join(f.root, 'PRIVATE_MISSING')]) {
    failure(() => compareCustom(root, pin, pin, []));
  }
  for (const commit of [null, 'HEAD', 'PRIVATE_COMMIT', pin.toUpperCase(), f.blob('PRIVATE_PAYLOAD')]) {
    failure(() => compareCustom(f.root, commit, pin, []));
    failure(() => compareCustom(f.root, pin, commit, []));
  }
  const invalid = [undefined, null, {}, 'target', [null], [1], [new String('a')], new Array(1),
    ['a', 'a'], Array.from({ length: 17 }, (_, i) => String(i))];
  for (const path of ['', '.', '..', '.git', 'x/.GIT', '/a', 'a/', 'a//b', 'a/b/c/d/e',
    'a.', 'a b', 'a\n', 'a\\b', 'é', 'a'.repeat(101)]) invalid.push([path]);
  for (const paths of invalid) failure(() => compareCustom(f.root, pin, pin, paths));
  assert.deepEqual(compareCustom(f.root, pin, pin, ['.gitignore', 'a/b/c/d', 'a'.repeat(100)]),
    { files: ['.gitignore', 'a'.repeat(100), 'a/b/c/d'].sort().map((path) => ({ path, status: 'missing' })) });
});
