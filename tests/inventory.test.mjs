import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from '../src/resolve.mjs';
import { verifyInventory } from '../src/inventory.mjs';

const row = (path, sha256 = 'a'.repeat(64)) => ({ path, type: 'file', sha256 });
const paths = { '.standards/base/check.mjs': 'base', '.standards/lang/check.mjs': 'lang' };
const rows = () => Object.keys(paths).map((path) => row(path));
const map = (names) => Object.fromEntries(names.map((path) => [path, null]));
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test('verifies a real resolver result with frozen, reordered data without mutation', () => {
  const release = (paths, requires = {}) => ({ options: {}, requires, conflicts: [], paths });
  const catalog = {
    base: { default: '2.0.0', versions: { '2.0.0': release(['.standards/base/check.mjs']) } },
    lang: { default: '2.0.0', versions: { '2.0.0': release(['.standards/lang/check.mjs'], { base: ['2.0.0'] }) } },
  };
  const result = resolve({ schema: 2, components: { base: { version: '2.0.0' }, lang: { version: '2.0.0' } } }, catalog);
  const expected = rows().map((entry, i) => ({ ...entry, sha256: String(i).repeat(64) }));
  const observed = expected.toReversed().map(({ path, type, sha256 }) => ({ sha256, type, path }));
  const inputs = freeze([result.paths, expected, observed]);
  const before = JSON.stringify(inputs);
  assert.equal(verifyInventory(...inputs), true);
  assert.equal(verifyInventory(Object.fromEntries(Object.entries(result.paths).reverse()), observed, expected), true);
  assert.equal(JSON.stringify(inputs), before);
});

test('rejects invalid top-level inputs and empty resolution', () => {
  for (const bad of [null, [], false, 1, 'paths', {}]) {
    assert.throws(() => verifyInventory(bad, rows(), rows()), /Invalid input/);
  }
  for (const bad of [null, {}, false, 1, 'entries']) {
    assert.throws(() => verifyInventory(paths, bad, rows()), /Invalid input/);
    assert.throws(() => verifyInventory(paths, rows(), bad), /Invalid input/);
  }
});

test('each inventory must independently match resolution exactly', () => {
  const variants = [[], rows().slice(1), [...rows(), row('.standards/extra')],
    [row('.standards/BASE/check.mjs'), rows()[1]], [row('.standards/renamed'), rows()[1]]];
  for (const entries of variants) {
    assert.throws(() => verifyInventory(paths, entries, rows()), /File-set mismatch/);
    assert.throws(() => verifyInventory(paths, rows(), entries), /File-set mismatch/);
    assert.throws(() => verifyInventory(paths, entries, entries), /File-set mismatch/);
  }
});

test('literal digests must match and altered valid digests fail in either inventory', () => {
  const altered = [row(Object.keys(paths)[0], 'b'.repeat(64)), rows()[1]];
  assert.throws(() => verifyInventory(paths, rows(), altered), /Digest mismatch/);
  assert.throws(() => verifyInventory(paths, altered, rows()), /Digest mismatch/);
});

test('rejects malformed entries, fields, types and digests in both inventories', () => {
  const valid = rows()[0];
  const badEntries = [null, [], false, 'entry', {}, { ...valid, extra: true },
    { path: valid.path, type: 'file' }, { path: valid.path, sha256: valid.sha256 },
    { type: 'file', sha256: valid.sha256 },
    ...['link', 'symlink', 'directory', 'File', '', null, 1, {}, []].map((type) => ({ ...valid, type })),
    ...['', 'a'.repeat(63), 'a'.repeat(65), 'A'.repeat(64), 'g'.repeat(64), 'a'.repeat(64) + '\n',
      'ａ'.repeat(64), null, 1, {}, []].map((sha256) => ({ ...valid, sha256 }))];
  for (const bad of badEntries) {
    assert.throws(() => verifyInventory(paths, [bad], rows()), /Invalid entry/);
    assert.throws(() => verifyInventory(paths, rows(), [bad]), /Invalid entry/);
  }
  const extra = JSON.parse(JSON.stringify({ ...valid, __proto__: null, constructor: 'SECRET' }));
  assert.throws(() => verifyInventory(paths, [extra], rows()), /Invalid entry/);
});

test('validates paths separately in resolution and both inventories', () => {
  const invalid = ['', '.standards', '.standards/', '.STANDARDS/a', 'custom/a', '/.standards/a',
    '.standards//a', '.standards/a/', '.standards/./a', '.standards/../a', '.standards/a.',
    '.standards/a./b', '.standards/a\\b', '.standards/a b', '.standards/é', '.standards/a\n',
    '.standards/a\0', '.standards/lock.json', '.standards/LOCK.JSON', '.standards/Lock.Json/x'];
  for (const path of invalid) {
    assert.throws(() => verifyInventory(map([path]), rows(), rows()), /Invalid path/);
    assert.throws(() => verifyInventory(paths, [row(path)], rows()), /Invalid path/);
    assert.throws(() => verifyInventory(paths, rows(), [row(path)]), /Invalid path/);
  }
  for (const path of [null, 0, {}, []]) {
    assert.throws(() => verifyInventory(paths, [row(path)], rows()), /Invalid path/);
    assert.throws(() => verifyInventory(paths, rows(), [row(path)]), /Invalid path/);
  }
});

test('collisions fail in every input regardless of order, including identical duplicates', () => {
  const pairs = [['.standards/A', '.standards/a'], ['.standards/A', '.standards/a/b'],
    ['.standards/a/b/c', '.standards/A/B'], ['.standards/a', '.standards/a']];
  for (const pair of pairs) {
    for (const names of [pair, pair.toReversed()]) {
      if (names[0] !== names[1]) {
        assert.throws(() => verifyInventory(map(names), rows(), rows()), /Collision\/duplicate/);
      }
      const entries = names.map((name) => row(name));
      assert.throws(() => verifyInventory(paths, entries, rows()), /Collision\/duplicate/);
      assert.throws(() => verifyInventory(paths, rows(), entries), /Collision\/duplicate/);
    }
  }
});

test('allows mixed-case shared directories, boundary siblings and ordinary dotted segments', () => {
  const names = ['.standards/A/x', '.standards/a/y', '.standards/lock.json.bak',
    '.standards/a/xy', '.standards/a/x-more', '.standards/_-/.hidden/...x/a..b'];
  const entries = names.map((name) => row(name));
  assert.equal(verifyInventory(map(names), entries, entries.toReversed()), true);
});

test('errors identify categories without exposing input data', () => {
  for (const entries of [[row('.standards/SECRET space')], [row('.standards/SECRET')],
    [{ ...rows()[0], sha256: 'SECRET' }], [row('.standards/SECRET'), row('.standards/secret')]]) {
    assert.throws(() => verifyInventory(paths, entries, rows()), (error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Invalid entry|Invalid path|Collision\/duplicate|File-set mismatch/);
      assert.doesNotMatch(error.message, /SECRET|secret/);
      return true;
    });
  }
});
