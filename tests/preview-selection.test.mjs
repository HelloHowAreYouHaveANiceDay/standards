import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { previewSelection } from '../src/preview-selection.mjs';
import { previewPolicy } from '../src/preview-policy.mjs';
import { resolve } from '../src/resolve.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));
const pin = (options = {}, version = '2.0.0') => ({ version, ...options });
const mode = (severity = 'required', hosts = ['macos', 'windows']) => ({ severity, hosts });
const release = (name, requires = {}, options = {}) => ({
  paths: [`.standards/${name}.txt`], requires, options, conflicts: [],
});

function fixture(components = { base: pin(), app: pin() }, policy = { base: mode() }, bytes = 'same') {
  const catalog = {
    base: { default: '2.0.0', versions: { '2.0.0': release('base') } },
    app: { default: '2.0.0', versions: {
      '2.0.0': release('app', { helper: ['2.0.0', '02.0.0'] }, { preset: ['plain', 'strict'] }),
      '3.0.0': release('app', { helper: ['2.0.0', '02.0.0'] }, { preset: ['strict', 'plain'] }),
    } },
    helper: { default: '2.0.0', versions: {
      '2.0.0': release('helper', {}, { enabled: [false, true] }),
      '02.0.0': release('helper', {}, { enabled: [true, false] }),
    } },
  };
  const manifest = { schema: 2, components };
  return {
    installation: {
      manifest, catalog,
      expected: {
        revision: 'a'.repeat(40), sha256: 'b'.repeat(64), checks: Object.keys(policy).sort(),
        files: Object.keys(resolve(manifest, catalog).paths).map((path) => ({
          path, type: 'file', sha256: createHash('sha256').update(bytes).digest('hex'),
        })),
      },
    },
    policy,
  };
}

function selection(input) {
  const { components, added } = resolve(input.installation.manifest, input.installation.catalog);
  return { components, added };
}

function expected(before, after) {
  const deltas = previewPolicy(before, after);
  return {
    before: selection(before), after: selection(after), ...deltas,
    reduced: deltas.checks.some((check) => check.reduced === true),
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

test('distinguishes explicit and implicit dependencies with identical resolved closure', () => {
  const before = fixture();
  const after = fixture({ base: pin(), app: pin(), helper: pin() });
  const result = previewSelection(before, after);
  assert.deepEqual(result, {
    before: {
      components: { app: pin({ preset: 'plain' }), base: pin(), helper: pin({ enabled: false }) },
      added: ['helper'],
    },
    after: {
      components: { app: pin({ preset: 'plain' }), base: pin(), helper: pin({ enabled: false }) },
      added: [],
    },
    files: [], checks: [], reduced: false,
  });
  assert.deepEqual(previewSelection(after, before), expected(after, before));
});

test('retains exact version pins, option changes and complete ordered file and check deltas', () => {
  const before = fixture(undefined, { zremoved: mode(), base: mode() }, 'old');
  const after = fixture({ base: pin(), app: pin({ preset: 'strict' }, '3.0.0'), helper: pin({}, '02.0.0') },
    { added: mode(), base: mode('advisory') }, 'new');
  const result = previewSelection(before, after);
  assert.deepEqual(result, expected(before, after));
  assert.deepEqual(result.after, {
    components: {
      app: pin({ preset: 'strict' }, '3.0.0'), base: pin(), helper: pin({ enabled: true }, '02.0.0'),
    },
    added: [],
  });
  assert.deepEqual(result.files.map(({ path }) => path), [
    '.standards/app.txt', '.standards/base.txt', '.standards/helper.txt', '.standards/lock.json',
  ]);
  assert.equal(result.reduced, true);
  assert.deepEqual(previewSelection(after, before), expected(after, before));
});

test('reports host loss despite simultaneous host addition and severity upgrade', () => {
  const before = fixture(undefined, { base: mode('advisory', ['macos']) });
  const after = fixture(undefined, { base: mode('required', ['windows']) });
  assert.deepEqual(previewSelection(before, after), {
    before: selection(before), after: selection(after), files: [],
    checks: [{ id: 'base', before: mode('advisory', ['macos']), after: mode('required', ['windows']), reduced: true }],
    reduced: true,
  });
  const strengthened = fixture(undefined, { base: mode() });
  assert.deepEqual(previewSelection(before, strengthened), expected(before, strengthened));
  assert.equal(previewSelection(before, strengthened).reduced, false);
});

test('identity retains defaults and implicit additions with isolated deterministic results', () => {
  const before = fixture();
  const after = fixture({ base: pin() }, { base: mode('advisory', ['windows']) }, 'new');
  const equivalent = reorder(before);
  equivalent.policy.base.hosts.reverse();
  const snapshot = clone([before, after, equivalent]);
  freeze([before, after, equivalent]);
  const identity = { before: selection(before), after: selection(before), files: [], checks: [], reduced: false };
  assert.deepEqual(previewSelection(before, before), identity);
  assert.deepEqual(previewSelection(before, equivalent), identity);
  const baseline = expected(before, after);
  for (let i = 0; i < 3; i++) {
    const result = previewSelection(equivalent, after);
    assert.deepEqual(result, baseline);
    result.before.components.helper.enabled = true;
    result.before.components.app.version = 'changed';
    result.before.added.push('changed');
    result.after.components.base.version = 'changed';
    result.after.added.push('changed');
    result.files[0].before = 'changed';
    result.files.push('changed');
    result.checks[0].before.hosts.push('changed');
    result.checks[0].after.severity = 'changed';
    result.checks.push('changed');
    assert.deepEqual(previewSelection(before, after), baseline);
  }
  const result = previewSelection(before, before);
  result.before.components.helper.enabled = true;
  result.before.added.length = 0;
  assert.deepEqual(result.after, identity.after);
  result.files.push('changed');
  result.checks.push('changed');
  assert.deepEqual(previewSelection(before, before), identity);
  assert.deepEqual([before, after, equivalent], snapshot);
});

test('redacts helper failures on either side into fresh plain errors', () => {
  const valid = fixture();
  const changed = (mutate) => { const value = clone(valid); mutate(value); return value; };
  const invalid = [
    undefined, null, [], {}, { ...valid, extra: 'SECRET' }, valid.installation,
    changed((value) => { value.policy.base.severity = 'SECRET'; }),
    changed((value) => { delete value.policy.base; }),
    changed((value) => { value.installation.expected.files = []; }),
    changed((value) => { value.installation.manifest = { profiles: { base: '1.0.0' } }; }),
    changed((value) => { value.installation.manifest.components.app.preset = 'SECRET'; }),
    changed((value) => { value.installation.catalog.app.versions['2.0.0'].requires.helper = ['9.0.0']; }),
  ];
  for (const value of invalid) {
    for (const inputs of [[value, valid], [valid, value]]) {
      let previous;
      for (let i = 0; i < 2; i++) {
        assert.throws(() => previewSelection(...inputs), (error) => {
          assert.equal(Object.getPrototypeOf(error), Error.prototype);
          assert.equal(error.message, 'Unable to preview selection');
          assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
          assert.notEqual(error, previous);
          previous = error;
          return true;
        });
      }
    }
  }
});
