import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { previewFiles } from '../src/preview-files.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function fixture(entries = [['Z.txt', 'removed'], ['edit.txt', 'old'], ['same.txt', 'same']]) {
  const files = entries.map(([name, bytes]) => ({ path: `.standards/${name}`, type: 'file', sha256: hash(bytes) }));
  return {
    manifest: { schema: 2, components: { base: { version: '2.0.0' } } },
    catalog: { base: { default: '2.0.0', versions: { '2.0.0': {
      paths: files.map(({ path }) => path), requires: {}, options: {}, conflicts: [],
    } } } },
    expected: { revision: 'a'.repeat(40), sha256: 'b'.repeat(64), checks: ['base'], files },
  };
}
// Independently construct the canonical lock, including its terminal LF.
function lockHash({ expected }) {
  return hash(Buffer.from(JSON.stringify({
    schema: 2, revision: expected.revision, sha256: expected.sha256,
    components: { base: { version: '2.0.0' } }, checks: expected.checks,
    files: [...expected.files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  }) + '\n'));
}
function pair() {
  return [fixture(), fixture([['a.txt', 'added'], ['edit.txt', 'new'], ['same.txt', 'same']])];
}
function rows(before, after) {
  return [
    { path: '.standards/Z.txt', before: hash('removed'), after: null },
    { path: '.standards/a.txt', before: null, after: hash('added') },
    { path: '.standards/edit.txt', before: hash('old'), after: hash('new') },
    { path: '.standards/lock.json', before: lockHash(before), after: lockHash(after) },
  ];
}

test('previews additions, removals, edits and lock in exact string order, omitting unchanged files', () => {
  const [before, after] = pair();
  const expected = rows(before, after);
  const result = previewFiles(before, after);
  assert.deepEqual(result, expected);
  result.forEach((row) => assert.deepEqual(Object.keys(row), ['path', 'before', 'after']));
  assert.deepEqual(previewFiles(after, before), expected.map(({ path, before, after }) => ({ path, before: after, after: before })));
  result[0].before = 'mutated';
  result.push({ path: 'extra' });
  assert.deepEqual(previewFiles(before, after), expected);
});

test('metadata alone changes the lock and identical previews return fresh empty arrays', () => {
  const before = fixture();
  const after = clone(before);
  after.expected.revision = 'c'.repeat(40);
  assert.deepEqual(previewFiles(before, after), [
    { path: '.standards/lock.json', before: lockHash(before), after: lockHash(after) },
  ]);
  const empty = previewFiles(before, before);
  assert.deepEqual(empty, []);
  empty.push('mutation');
  assert.deepEqual(previewFiles(before, before), []);
});

test('accepts reordered equivalent frozen JSON without mutation', () => {
  const [before, after] = pair();
  const reorder = (value) => {
    if (Array.isArray(value)) return value.map(reorder);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).reverse().map(([key, entry]) => [key, reorder(entry)]));
    return value;
  };
  const equivalent = reorder(before);
  equivalent.expected.files.reverse();
  equivalent.catalog.base.versions['2.0.0'].paths.reverse();
  const inputs = freeze([before, after, equivalent]);
  const snapshot = JSON.stringify(inputs);
  assert.deepEqual(previewFiles(equivalent, before), []);
  assert.deepEqual(previewFiles(equivalent, after), rows(before, after));
  assert.equal(JSON.stringify(inputs), snapshot);
});

test('sanitizes malformed wrappers and rendering failures on either side into fresh plain errors', () => {
  const valid = fixture();
  const missing = clone(valid);
  delete missing.expected;
  const invalidManifest = clone(valid);
  invalidManifest.manifest.components.base.version = 'SECRET';
  const missingFile = clone(valid);
  missingFile.expected.files.pop();
  const duplicate = clone(valid);
  duplicate.expected.files.push(clone(duplicate.expected.files[0]));
  const extra = clone(valid);
  extra.expected.files.push({ path: '.standards/SECRET', type: 'file', sha256: hash('secret') });
  const variants = [undefined, null, [], 1, 'SECRET', {}, missing,
    { ...valid, extra: 'SECRET' }, { manifest: valid.manifest, catalog: valid.catalog, other: valid.expected },
    invalidManifest, missingFile, duplicate, extra];
  for (const invalid of variants) {
    for (const inputs of [[invalid, valid], [valid, invalid]]) {
      let previous;
      for (let i = 0; i < 2; i++) assert.throws(() => previewFiles(...inputs), (error) => {
        assert.equal(Object.getPrototypeOf(error), Error.prototype);
        assert.equal(error.message, 'Unable to preview files');
        assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
        assert.notEqual(error, previous);
        previous = error;
        return true;
      });
    }
  }
});
