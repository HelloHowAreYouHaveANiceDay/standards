import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { planBlobs } from '../src/plan-blobs.mjs';

const file = (path = 'file', bytes = Buffer.from('content'), mode = '100644') =>
  ({ path, mode, bytes });

function rejected(run) {
  let previous;
  for (let i = 0; i < 2; i++) {
    assert.throws(run, (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to plan blobs');
      assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
      assert.notEqual(error, previous);
      previous = error;
      return true;
    });
  }
}

function eitherSide(entries) {
  rejected(() => planBlobs(entries, []));
  rejected(() => planBlobs([], entries));
}

test('plans all change types using exact Git blob identities from independent bytes', () => {
  const root = mkdtempSync(fileURLToPath(new URL('../.plan-blobs-test-', import.meta.url)));
  try {
    execFileSync('git', ['init', '--object-format=sha1', '--quiet', root]);
    const identity = ({ mode, bytes }) => ({ mode, oid: execFileSync('git',
      ['hash-object', '--stdin', '--no-filters'], { cwd: root, input: bytes, encoding: 'utf8' }).trim() });
    const binary = Buffer.from([42, 0, 255, 128, 13, 10, 42]).subarray(1, 6);
    const before = [file('same'), file('edit', Buffer.from('old')), file('mode'),
      file('move-old', binary), file('delete'), file('Case'), file('tree'), file('leaf/child')];
    const after = [file('same'), file('edit', Buffer.from('雪🙂\n')), file('mode', Buffer.from('content'), '100755'),
      file('move-new', binary), file('add', Buffer.alloc(0)), file('case'),
      file('tree/child'), file('leaf')];
    const paths = ['Case', 'add', 'case', 'delete', 'edit', 'leaf', 'leaf/child', 'mode',
      'move-new', 'move-old', 'tree', 'tree/child'];
    const expected = paths.map((path) => ({ path,
      before: before.some((entry) => entry.path === path) ? identity(before.find((entry) => entry.path === path)) : null,
      after: after.some((entry) => entry.path === path) ? identity(after.find((entry) => entry.path === path)) : null,
    }));
    assert.deepEqual(planBlobs(before, after), expected);
    assert.deepEqual(planBlobs([...before].reverse(), [...after].reverse()), expected);
    for (const row of expected) {
      for (const side of [row.before, row.after]) if (side) assert.match(side.oid, /^[0-9a-f]{40}$/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('accepts empty inventories, identity, null prototypes and extra array properties', () => {
  assert.deepEqual(planBlobs([], []), []);
  const entries = [Object.assign(Object.create(null), file('A_0-9/.dot/a..b'))];
  entries.extra = 'ignored';
  assert.deepEqual(planBlobs(entries, entries.map((entry) => ({ ...entry, bytes: Buffer.from(entry.bytes) }))), []);
  assert.equal(planBlobs([], entries).length, 1);
  assert.deepEqual(planBlobs([file('a'), file('ab/child')], []).map((row) => row.path), ['a', 'ab/child']);
});

test('does not mutate inputs or share records across results, paths or sides', () => {
  const shared = Buffer.from('content');
  const before = Object.freeze([Object.freeze(file('a', shared)), Object.freeze(file('b', shared))]);
  const after = Object.freeze(before.map((entry) => Object.freeze({ ...entry, mode: '100755' })));
  const snapshot = JSON.stringify([before, after]);
  const first = planBlobs(before, after);
  const second = planBlobs(before, after);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  for (let i = 0; i < first.length; i++) {
    assert.deepEqual(Object.keys(first[i]), ['path', 'before', 'after']);
    assert.deepEqual(Object.keys(first[i].before), ['mode', 'oid']);
    assert.deepEqual(Object.keys(first[i].after), ['mode', 'oid']);
    assert.notEqual(first[i], second[i]);
    assert.notEqual(first[i].before, second[i].before);
    assert.notEqual(first[i].after, second[i].after);
    assert.notEqual(first[i].before, first[i].after);
  }
  const saved = structuredClone(second);
  first[0].before.mode = 'changed';
  first[0].after.oid = 'changed';
  first[0].path = 'changed';
  first.pop();
  assert.equal(JSON.stringify([before, after]), snapshot);
  shared.fill(0);
  assert.deepEqual(second, saved);
  assert.notEqual(second[0].before, second[1].before);
  assert.notEqual(second[0].after, second[1].after);
});

test('rejects invalid paths without normalization or trailing-line acceptance', () => {
  for (const path of ['', '.', '..', '.git', '.GIT', 'a/.GiT/b', 'a/./b', 'a/../b',
    '/a', 'a/', 'a//b', 'a\\b', 'a b', 'a\t', 'a\n', 'a\r', 'a\0', 'a:b', 'é', 'a/雪',
    new String('file'), 1, null, undefined]) eitherSide([{ ...file(), path }]);
});

test('rejects duplicate paths and leaf/directory collisions in either order on either side', () => {
  for (const paths of [['a', 'a'], ['a', 'a/b'], ['a', 'a/b/c'], ['a/b', 'a/b/c']]) {
    eitherSide(paths.map((path) => file(path)));
    eitherSide(paths.toReversed().map((path) => file(path)));
  }
});

test('rejects malformed containers and records with fresh redacted errors', () => {
  for (const value of [undefined, null, {}, 'SECRET', new Set(), { 0: file(), length: 1 },
    new Array(1), [file(), , file('b')]]) eitherSide(value);
  const inherited = Object.create(file());
  const custom = Object.assign(Object.create({ secret: 'SECRET' }), file());
  for (const entry of [undefined, null, [], 'SECRET', 1, true, {}, inherited, custom,
    { path: 'file', mode: '100644' }, { mode: '100644', bytes: Buffer.alloc(0) },
    { path: 'file', bytes: Buffer.alloc(0) }, { ...file(), extra: 'SECRET' },
    ...['100600', '120000', '040000', 100644, new String('100644'), null].map((mode) => ({ ...file(), mode })),
    ...['SECRET', new Uint8Array(), new ArrayBuffer(0), [], null, { type: 'Buffer', data: [] }]
      .map((bytes) => ({ ...file(), bytes }))]) eitherSide([entry]);
});
