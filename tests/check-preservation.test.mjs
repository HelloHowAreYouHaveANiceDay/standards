import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { compareCustom } from '../src/compare-custom.mjs';
import { checkPreservation } from '../src/check-preservation.mjs';

const guidancePaths = ['AGENTS.md', 'CLAUDE.md', '.standards/CONTEXT.md',
  '.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS',
  '.github/PULL_REQUEST_TEMPLATE.md', 'PULL_REQUEST_TEMPLATE.md',
  'docs/PULL_REQUEST_TEMPLATE.md'].sort();

function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), 'check-preservation-fixture-'));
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
  return { root, blob, tree, pin };
}

function expected(custom = [], changes = {}, status = 'review') {
  return { status, custom, guidance: guidancePaths.map((path) =>
    ({ path, status: changes[path] ?? 'missing' })) };
}

function failure(fn) {
  let caught;
  assert.throws(fn, (error) => {
    caught = error;
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to check preservation');
    assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
    return true;
  });
  return caught;
}

test('preserved requires unchanged guidance and every custom claim; empty custom makes no claims', (t) => {
  const f = fixture(t);
  const oid = f.blob('PRIVATE guidance and custom');
  const pin = f.pin([['AGENTS.md', oid], ['custom', oid]]);
  const paths = Object.freeze(['custom', 'AGENTS.md']);
  const custom = compareCustom(f.root, pin, pin, paths).files;
  assert.deepEqual(checkPreservation(f.root, pin, pin, paths),
    expected(custom, { 'AGENTS.md': 'unchanged' }, 'preserved'));
  assert.deepEqual(paths, ['custom', 'AGENTS.md']);
  assert.deepEqual(checkPreservation(f.root, pin, pin, Object.freeze([])),
    expected([], { 'AGENTS.md': 'unchanged' }, 'preserved'));
  assert.deepEqual(checkPreservation(f.root, pin, pin, ['absent']),
    expected([{ path: 'absent', status: 'missing' }], { 'AGENTS.md': 'unchanged' }));
  const empty = f.pin();
  assert.deepEqual(checkPreservation(f.root, empty, empty, []), expected());
  const all = f.pin([
    ...['AGENTS.md', 'CLAUDE.md', 'CODEOWNERS', 'PULL_REQUEST_TEMPLATE.md'].map((path) => [path, oid]),
    ['.github', f.tree([['CODEOWNERS', oid], ['PULL_REQUEST_TEMPLATE.md', oid]]), '040000', 'tree'],
    ['docs', f.tree([['CODEOWNERS', oid], ['PULL_REQUEST_TEMPLATE.md', oid]]), '040000', 'tree'],
    ['.standards', f.tree([['CONTEXT.md', oid]]), '040000', 'tree'],
  ]);
  assert.deepEqual(checkPreservation(f.root, all, all, []),
    expected([], Object.fromEntries(guidancePaths.map((path) => [path, 'unchanged'])), 'preserved'));
});

test('content, mode, both, added and removed changes require review independently in each list', (t) => {
  const f = fixture(t);
  const old = f.blob('PRIVATE old');
  const next = f.blob('PRIVATE next');
  const states = {
    missing: [], present: [['AGENTS.md', old], ['custom', old]],
    content: [['AGENTS.md', next], ['custom', next]],
    mode: [['AGENTS.md', old, '100755'], ['custom', old, '100755']],
    both: [['AGENTS.md', next, '100755'], ['custom', next, '100755']],
  };
  const pins = Object.fromEntries(Object.entries(states).map(([key, entries]) => [key, f.pin(entries)]));
  for (const [before, after, status] of [
    ['missing', 'present', 'added'], ['present', 'missing', 'removed'],
    ['present', 'content', 'content'], ['present', 'mode', 'mode'], ['present', 'both', 'both'],
  ]) {
    assert.deepEqual(checkPreservation(f.root, pins[before], pins[after], ['custom', 'AGENTS.md']),
      expected([{ path: 'AGENTS.md', status }, { path: 'custom', status }], { 'AGENTS.md': status }));
  }
  const stable = ['AGENTS.md', old];
  for (const entry of [['custom', next], ['custom', old, '100755'], ['custom', next, '100755']]) {
    const after = f.pin([stable, entry]);
    assert.deepEqual(checkPreservation(f.root, pins.present, after, ['custom']),
      expected(compareCustom(f.root, pins.present, after, ['custom']).files, { 'AGENTS.md': 'unchanged' }));
  }
});

test('guidance wrong-type overrides malformed in both directions, including absent evidence', (t) => {
  const f = fixture(t);
  const oid = f.blob('PRIVATE valid');
  const pins = {
    missing: f.pin(), present: f.pin([['AGENTS.md', oid]]),
    malformed: f.pin([['AGENTS.md', f.blob(Buffer.from([255]))]]),
    'wrong-type': f.pin([['AGENTS.md', oid, '120000']]),
  };
  for (const [old, before] of Object.entries(pins)) {
    for (const [next, after] of Object.entries(pins)) {
      const status = [old, next].includes('wrong-type') ? 'wrong-type'
        : [old, next].includes('malformed') ? 'malformed'
          : old === 'missing' ? (next === 'missing' ? 'missing' : 'added')
            : next === 'missing' ? 'removed' : 'unchanged';
      assert.deepEqual(checkPreservation(f.root, before, after, ['AGENTS.md']),
        expected(compareCustom(f.root, before, after, ['AGENTS.md']).files,
          { 'AGENTS.md': status }, status === 'unchanged' ? 'preserved' : 'review'));
    }
  }
  for (const bytes of ['\uFEFFPRIVATE', 'PRIVATE\0text']) {
    const pin = f.pin([['AGENTS.md', f.blob(bytes)]]);
    assert.deepEqual(checkPreservation(f.root, pin, pin, []), expected([], { 'AGENTS.md': 'malformed' }));
  }
  const directory = f.pin([['AGENTS.md', f.tree([['leaf', oid]]), '040000', 'tree']]);
  const parent = f.pin([['docs', oid, '120000']]);
  assert.deepEqual(checkPreservation(f.root, directory, directory, []),
    expected([], { 'AGENTS.md': 'wrong-type' }));
  assert.deepEqual(checkPreservation(f.root, parent, pins.missing, []),
    expected([], { 'docs/CODEOWNERS': 'wrong-type', 'docs/PULL_REQUEST_TEMPLATE.md': 'wrong-type' }));
});

test('invalid arguments and capture failures throw fresh exact redacted errors without partial results', (t) => {
  const f = fixture(t);
  const pin = f.pin();
  const invalid = [undefined, null, {}, 'target', [null], [1], new Array(1), ['a', 'a'],
    Array.from({ length: 17 }, (_, i) => String(i))];
  for (const path of ['', '.', '..', '.git', 'x/.GIT', '/a', 'a/', 'a//b', 'a/b/c/d/e',
    'a.', 'a b', 'a\n', 'a\\b', 'é', 'a'.repeat(101)]) invalid.push([path]);
  for (const paths of invalid) failure(() => checkPreservation(f.root, pin, pin, paths));
  for (const root of [null, '.', join(f.root, 'PRIVATE_MISSING')]) {
    failure(() => checkPreservation(root, pin, pin, []));
  }
  const broken = f.pin([['.standards', f.blob('PRIVATE')]]);
  for (const commit of [undefined, null, 'HEAD', pin.toUpperCase(), '0'.repeat(40),
    f.blob('PRIVATE'), broken]) {
    for (const paths of [[], ['custom']]) {
      failure(() => checkPreservation(f.root, commit, pin, paths));
      failure(() => checkPreservation(f.root, pin, commit, paths));
    }
  }
  const first = failure(() => checkPreservation());
  const second = failure(() => checkPreservation());
  assert.notEqual(first, second);
});
