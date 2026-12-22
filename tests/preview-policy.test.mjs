import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { previewFiles } from '../src/preview-files.mjs';
import { previewPolicy } from '../src/preview-policy.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));
const mode = (severity = 'required', hosts = ['macos', 'windows']) => ({ severity, hosts });
function fixture(policy = { base: mode() }, entries = [['same.txt', 'same']]) {
  const files = entries.map(([name, bytes]) => ({
    path: `.standards/${name}`, type: 'file',
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }));
  return {
    installation: {
      manifest: { schema: 2, components: { base: { version: '2.0.0' } } },
      catalog: { base: { default: '2.0.0', versions: { '2.0.0': {
        paths: files.map(({ path }) => path), requires: {}, options: {}, conflicts: [],
      } } } },
      expected: {
        revision: 'a'.repeat(40), sha256: 'b'.repeat(64),
        checks: Object.keys(policy).sort(), files,
      },
    },
    policy,
  };
}
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function reorder(value) {
  if (Array.isArray(value)) return value.map(reorder);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).reverse().map(([key, entry]) => [key, reorder(entry)]));
  }
  return value;
}

test('pairs real file changes with ordered mixed policy deltas and reverses them', () => {
  const before = fixture({
    zremoved: mode('advisory', ['windows']), unchanged: mode(),
    downgrade: mode(), constructor: mode('advisory', ['macos']),
  }, [['remove.txt', 'removed'], ['edit.txt', 'old'], ['same.txt', 'same']]);
  const after = fixture({
    unchanged: mode(), downgrade: mode('advisory'),
    constructor: mode('required'), added: mode('required', ['windows']),
  }, [['add.txt', 'added'], ['edit.txt', 'new'], ['same.txt', 'same']]);
  const checks = [
    { id: 'added', before: null, after: mode('required', ['windows']), reduced: false },
    { id: 'constructor', before: mode('advisory', ['macos']), after: mode(), reduced: false },
    { id: 'downgrade', before: mode(), after: mode('advisory'), reduced: true },
    { id: 'zremoved', before: mode('advisory', ['windows']), after: null, reduced: true },
  ];
  const result = previewPolicy(before, after);
  assert.deepEqual(result, { files: previewFiles(before.installation, after.installation), checks });
  assert.deepEqual(result.files.map(({ path }) => path), [
    '.standards/add.txt', '.standards/edit.txt', '.standards/lock.json', '.standards/remove.txt',
  ]);
  assert.deepEqual(Object.keys(result), ['files', 'checks']);
  result.checks.forEach((row) => {
    assert.deepEqual(Object.keys(row), ['id', 'before', 'after', 'reduced']);
    for (const side of [row.before, row.after]) {
      if (side) assert.deepEqual(Object.keys(side), ['severity', 'hosts']);
    }
  });
  assert.deepEqual(previewPolicy(after, before), {
    files: result.files.map(({ path, before, after }) => ({ path, before: after, after: before })),
    checks: checks.map(({ id, before, after }, index) => ({
      id, before: after, after: before, reduced: [true, true, false, false][index],
    })),
  });
});

test('policy-only changes preserve file deltas and report host loss through upgrades and swaps', () => {
  const before = fixture({ swap: mode('advisory', ['macos']), loss: mode(), upgrade: mode('advisory') });
  const after = clone(before);
  after.policy = { swap: mode('required', ['windows']), loss: mode('required', ['macos']), upgrade: mode() };
  assert.deepEqual(previewPolicy(before, after), { files: [], checks: [
    { id: 'loss', before: mode(), after: mode('required', ['macos']), reduced: true },
    { id: 'swap', before: mode('advisory', ['macos']), after: mode('required', ['windows']), reduced: true },
    { id: 'upgrade', before: mode('advisory'), after: mode(), reduced: false },
  ] });
  assert.deepEqual(previewPolicy(after, before).checks.map(({ reduced }) => reduced), [false, true, true]);
});

test('identical and reordered frozen inputs are unchanged and produce isolated outputs', () => {
  const before = fixture({ constructor: mode(), base: mode() });
  const equivalent = reorder(before);
  Object.values(equivalent.policy).forEach(({ hosts }) => hosts.reverse());
  const after = clone(before);
  after.policy.base = mode('advisory', ['windows']);
  const inputs = freeze([before, equivalent, after]);
  const snapshot = JSON.stringify(inputs);
  assert.deepEqual(previewPolicy(before, before), { files: [], checks: [] });
  assert.deepEqual(previewPolicy(before, equivalent), { files: [], checks: [] });
  const expected = previewPolicy(before, after);
  const result = previewPolicy(equivalent, after);
  assert.deepEqual(result, expected);
  assert.notEqual(result.checks[0].before, before.policy.base);
  assert.notEqual(result.checks[0].after, after.policy.base);
  result.checks[0].before.hosts.push('mutation');
  result.checks[0].after.hosts[0] = 'mutation';
  result.checks[0].before.severity = 'mutation';
  result.checks.push('mutation');
  result.files.push('mutation');
  assert.deepEqual(previewPolicy(before, after), expected);
  const empty = previewPolicy(before, equivalent);
  empty.files.push('mutation');
  empty.checks.push('mutation');
  assert.deepEqual(previewPolicy(before, equivalent), { files: [], checks: [] });
  assert.equal(JSON.stringify(inputs), snapshot);
});

test('sanitizes invalid wrappers, installations and policies on either side into fresh plain errors', () => {
  const valid = fixture();
  const changed = (mutate) => { const value = clone(valid); mutate(value); return value; };
  const variants = [
    undefined, null, [], 1, 'SECRET', {},
    { installation: valid.installation }, { policy: valid.policy },
    { ...valid, extra: 'SECRET' },
    ...[null, [], {}, 'SECRET'].map((installation) => ({ ...valid, installation })),
    changed(({ installation }) => { installation.manifest.components.base.version = 'SECRET'; }),
    changed(({ installation }) => { installation.expected.files = []; }),
    ...[[], ['base', 'base'], ['z', 'base'], ['Base']].map((checks) =>
      changed(({ installation }) => { installation.expected.checks = checks; })),
    ...[null, [], 1, 'SECRET', {}, { extra: mode() }, { base: mode(), extra: mode() }]
      .map((policy) => ({ ...valid, policy })),
    ...[null, [], 'required', {}, { severity: 'required' }, { hosts: ['macos'] },
      { ...mode(), extra: 'SECRET' }, mode('Required'), mode('required '), mode(null),
      mode(1), mode('required', []), mode('required', ['linux']),
      mode('required', ['macos', 'macos']), mode('required', ['windows', 'windows']),
      mode('required', ['macos', 'Windows']), mode('required', ['macos ']),
      mode('required', [null]), mode('required', 'macos'), mode('required', null)]
      .map((base) => ({ ...valid, policy: { base } })),
    // An inherited constructor must not satisfy the required own policy key.
    (() => { const value = fixture({ constructor: mode() }); value.policy = {}; return value; })(),
  ];
  for (const invalid of variants) {
    for (const inputs of [[invalid, valid], [valid, invalid]]) {
      let previous;
      for (let i = 0; i < 2; i++) assert.throws(() => previewPolicy(...inputs), (error) => {
        assert.equal(Object.getPrototypeOf(error), Error.prototype);
        assert.equal(error.message, 'Unable to preview policy');
        assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
        assert.notEqual(error, previous);
        previous = error;
        return true;
      });
    }
  }
});
