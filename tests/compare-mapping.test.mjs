import test from 'node:test';
import assert from 'node:assert/strict';
import { compareMapping } from '../src/compare-mapping.mjs';

const pin = (options = {}) => ({ version: '2.0.0', ...options });
const legacy = (profiles = {}) => ({ profiles: { base: '1.2.3', ...profiles } });
const manifest = (components = {}) => ({ schema: 2, components: { base: pin(), ...components } });
const entry = (options = {}, requires = {}) => ({
  default: '2.0.0',
  versions: { '2.0.0': { options, requires, conflicts: [], paths: [] } },
});
const catalog = () => ({
  base: entry(),
  rust: entry({ unsafe: [false, true] }),
  go: entry({ mode: ['standard', 'strict'] }),
  typescript: entry({ preset: ['plain', 'react', 'vue'] }),
  'ci-local': entry(),
  'release-local': entry({}, { 'ci-local': ['2.0.0'] }),
  logging: entry(),
  'python-base': entry(),
});
const report = (missing = [], added = [], changed = [], baseline = 'mapped') => ({
  status: baseline === 'mapped' && !missing.length && !added.length && !changed.length ? 'matched' : 'review',
  baseline, missing, added, changed,
});
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function reverse(value) {
  if (Array.isArray(value)) return value.map(reverse);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reverse(item)]));
  }
  return value;
}

test('matches selections across versions and implicit option values with exact output keys', () => {
  const result = compareMapping(legacy({ 'go-base': '9.8.7' }), true, manifest({ go: pin() }), catalog());
  assert.deepEqual(result, report());
  assert.deepEqual(Object.keys(result), ['status', 'baseline', 'missing', 'added', 'changed']);
  assert.equal(result instanceof Promise, false);
});

test('reports sorted unique missing, added and changed names together', () => {
  assert.deepEqual(compareMapping(legacy({
    'rust-base': '1.2.3', 'rust-unsafe': '1.2.3', 'react-ts': '1.2.3',
    'python-base': '1.2.3', logging: '1.2.3',
  }), true, manifest({ typescript: pin({ preset: 'vue' }), rust: pin(), 'release-local': pin(), go: pin() }), catalog()),
  report(['logging', 'python-base'], ['ci-local', 'go', 'release-local'], ['rust', 'typescript']));
});

test('automatic prerequisites count as present rather than added', () => {
  assert.deepEqual(compareMapping(legacy({ 'ci-local': '1.2.3', 'release-local': '1.2.3' }), true,
    manifest({ 'release-local': pin() }), catalog()), report());
});

test('extra defaults and multiple option differences flag a component once', () => {
  const fixture = catalog();
  fixture.rust = entry({ unsafe: [false, true], checks: ['extra'], audit: [true] });
  fixture.base = entry({ strict: [true] });
  assert.deepEqual(compareMapping(legacy({ 'rust-base': '1.2.3', 'rust-unsafe': '1.2.3' }), true,
    manifest({ rust: pin() }), fixture), report([], [], ['base', 'rust']));
});

test('missing options, stronger values and different primitive types require review', () => {
  for (const options of [{}, { unsafe: [true] }, { unsafe: ['false'] }, { unsafe: [0] }, { unsafe: [null] }]) {
    const fixture = catalog();
    fixture.rust = entry(options);
    assert.deepEqual(compareMapping(legacy({ 'rust-base': '1.2.3' }), true,
      manifest({ rust: pin() }), fixture), report([], [], ['rust']));
  }
});

test('empty and partial baselines never match and retain their component differences', () => {
  assert.deepEqual(compareMapping(undefined, false, manifest(), catalog()), report([], ['base'], [], 'empty'));
  assert.deepEqual(compareMapping(undefined, true, manifest(), catalog()), report([], ['base'], [], 'review'));
  assert.deepEqual(compareMapping(legacy(), false, manifest(), catalog()), report([], [], [], 'review'));
  assert.deepEqual(compareMapping(legacy({ logging: '1.2.3' }), false, manifest(), catalog()),
    report(['logging'], [], [], 'review'));
  assert.deepEqual(compareMapping(legacy({ base: '1.0.0' }), true, manifest(), catalog()),
    report([], [], [], 'review'));
});

test('ambiguous and malformed baselines still compare the resolved target', () => {
  assert.deepEqual(compareMapping(legacy({ 'react-ts': '1.2.3', 'vue-ts': '1.2.3', logging: '1.2.3' }), true,
    manifest({ typescript: pin() }), catalog()), report(['logging'], ['typescript'], [], 'review'));
  assert.deepEqual(compareMapping(null, true, manifest(), catalog()), report([], ['base'], [], 'review'));
});

test('reordered frozen inputs produce identical reports and preserve all inputs', () => {
  const inputs = freeze([legacy({ 'rust-base': '1.2.3', 'rust-unsafe': '1.2.3', logging: '1.2.3' }), true,
    manifest({ rust: pin({ unsafe: true }), typescript: pin() }), catalog()]);
  const before = JSON.stringify(inputs);
  const result = compareMapping(...inputs);
  assert.deepEqual(result, report(['logging'], ['typescript']));
  assert.equal(JSON.stringify(result), JSON.stringify(compareMapping(...inputs.map(reverse))));
  result.added.push('private');
  assert.equal(JSON.stringify(inputs), before);
  assert.deepEqual(compareMapping(...inputs), report(['logging'], ['typescript']));
});

test('requires a primitive boolean and throws fresh errors without attached details', () => {
  const errors = [];
  for (const vendor of [undefined, null, 0, 1, '', 'false', [], {}, new Boolean(true)]) {
    assert.throws(() => compareMapping(legacy(), vendor, manifest(), catalog()), (error) => {
      assert.equal(error.constructor, Error);
      assert.equal(error.message, 'Unable to compare migration mapping');
      assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
      assert.ok(!errors.includes(error));
      errors.push(error);
      return true;
    });
  }
});

test('rejected targets and catalogs redact errors even when the baseline requires review', () => {
  const fixture = catalog();
  fixture.base.versions['2.0.0'].paths = ['PRIVATE/path'];
  fixture.logging.versions['2.0.0'].paths = ['PRIVATE/path'];
  const old = legacy({ secret: 'PRIVATE_PIN', 'react-ts': '1.2.3', 'vue-ts': '1.2.3' });
  const cases = [
    [manifest({ logging: pin() }), fixture],
    [manifest({ secret: pin({ token: 'PRIVATE_VALUE' }) }), catalog()],
    [manifest(), null],
    [{ schema: 1, components: {} }, catalog()],
  ];
  for (const [target, releases] of cases) {
    const inputs = freeze([old, true, target, releases]);
    const before = JSON.stringify(inputs);
    assert.throws(() => compareMapping(...inputs), (error) => {
      assert.equal(error.message, 'Unable to compare migration mapping');
      assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
      assert.doesNotMatch(String(error.stack), /PRIVATE|ambiguous|secret/);
      return true;
    });
    assert.equal(JSON.stringify(inputs), before);
  }
  assert.deepEqual(compareMapping(old, true, manifest(), catalog()), report([], [], [], 'review'));
});
