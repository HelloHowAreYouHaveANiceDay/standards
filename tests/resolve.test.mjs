import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from '../src/resolve.mjs';

const pin = (options = {}, version = '2.0.0') => ({ version, ...options });
const manifest = (components = {}) => ({ schema: 2, components: { base: pin(), ...components } });
const release = (name, requires = {}, options = {}) => ({
  options, requires, conflicts: [], paths: [`.standards/${name}/check.mjs`],
});
const entry = (name, requires, options) => ({
  default: '2.0.0', versions: { '2.0.0': release(name, requires, options) },
});
function catalog() {
  return {
    base: entry('base'),
    rust: entry('rust', { base: ['2.0.0'] }, { unsafe: [false, true] }),
    go: entry('go', { base: ['2.0.0'] }, { mode: ['standard', 'strict'] }),
    typescript: entry('typescript', { base: ['2.0.0'] }, { preset: ['plain', 'react'] }),
    'ci-local': entry('ci-local', { base: ['2.0.0'] }),
    'release-local': entry('release-local', { 'ci-local': ['2.0.0'] }),
  };
}
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function reversed(value) {
  if (Array.isArray(value)) return value.map(reversed);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reversed(v)]));
  return value;
}

test('pure resolution supports languages, explicit choices, defaults and mandatory closure', () => {
  const input = freeze(manifest({ rust: pin({ unsafe: true }), go: pin(), typescript: pin({ preset: 'react' }), 'release-local': pin() }));
  const fixture = freeze(catalog());
  const before = JSON.stringify([input, fixture]);
  const result = resolve(input, fixture);
  assert.deepEqual(result.components, {
    base: pin(), 'ci-local': pin(), go: pin({ mode: 'standard' }),
    'release-local': pin(), rust: pin({ unsafe: true }), typescript: pin({ preset: 'react' }),
  });
  assert.deepEqual(result.added, ['ci-local']);
  assert.equal(result.paths['.standards/ci-local/check.mjs'], 'ci-local');
  assert.equal(Object.keys(result.paths).length, 6);
  assert.equal(JSON.stringify([input, fixture]), before);
  assert.equal(JSON.stringify(result), JSON.stringify(resolve(reversed(input), reversed(fixture))));
  assert.deepEqual(resolve(manifest({ rust: pin({ unsafe: false }) }), fixture).components.rust, pin({ unsafe: false }));
});

test('diamonds resolve once and additions and maps use default string sorting', () => {
  const fixture = catalog();
  fixture.app = entry('app', { zed: ['2.0.0'], alpha: ['2.0.0'] }, { zoo: ['z'], Alpha: ['a'] });
  fixture.zed = entry('zed', { shared: ['2.0.0'] });
  fixture.alpha = entry('alpha', { shared: ['2.0.0'] });
  fixture.shared = entry('shared', { base: ['2.0.0'] });
  const result = resolve(manifest({ app: pin() }), fixture);
  assert.deepEqual(result.added, ['alpha', 'shared', 'zed']);
  assert.deepEqual(Object.keys(result.components), ['alpha', 'app', 'base', 'shared', 'zed']);
  assert.deepEqual(Object.keys(result.components.app), ['version', 'Alpha', 'zoo']);
  assert.equal(JSON.stringify(result), JSON.stringify(resolve(reversed(manifest({ app: pin() })), reversed(fixture))));
});

test('explicit versions win, defaults never search, and versions compare literally', () => {
  const fixture = catalog();
  fixture.rust.versions['02.0.0'] = release('rust', { base: ['2.0.0'] }, { unsafe: [true, false] });
  fixture.go.versions['2.0.0'].requires.rust = ['02.0.0'];
  assert.throws(() => resolve(manifest({ go: pin() }), fixture), /rust/);
  const result = resolve(manifest({ go: pin(), rust: pin({}, '02.0.0') }), fixture);
  assert.deepEqual(result.components.rust, pin({ unsafe: true }, '02.0.0'));
  fixture.rust.default = '9.0.0';
  assert.throws(() => resolve(manifest({ go: pin() }), fixture), /rust/);
});

test('all edges constrain shared explicit and implicit prerequisites', () => {
  for (const explicit of [false, true]) {
    const fixture = catalog();
    fixture.go.versions['2.0.0'].requires.rust = ['2.0.0'];
    fixture.typescript.versions['2.0.0'].requires.rust = ['3.0.0'];
    assert.throws(() => resolve(manifest({ go: pin(), typescript: pin(), ...(explicit ? { rust: pin() } : {}) }), fixture), /rust/);
  }
});

test('reject malformed manifest shapes and legacy selections', () => {
  for (const input of [null, [], false, {}, { schema: '2', components: {} }, { schema: 1, components: {} },
    { schema: 2, components: null }, { schema: 2, components: [] }, { schema: 2, components: {} },
    { ...manifest(), extra: true }, { profiles: { base: '1.0.0' } }]) {
    assert.throws(() => resolve(input, catalog()), Error);
  }
});

test('reject unknown components, malformed pins and unsupported exact versions', () => {
  for (const name of ['rust-base', 'Rust', 'bad_name', 'toString', 'constructor']) {
    assert.throws(() => resolve(manifest({ [name]: pin() }), catalog()), new RegExp(name));
  }
  for (const choice of [null, [], '2.0.0', {}, pin({}, 2), pin({}, '2.0'), pin({}, '2.0.0\n'),
    pin({}, ' 2.0.0'), pin({}, '2.0.0-beta'), pin({}, '２.0.0'), pin({}, '3.0.0')]) {
    assert.throws(() => resolve(manifest({ rust: choice }), catalog()), /rust/);
  }
});

test('options require known ASCII names and strict allowed scalar values without echoing values', () => {
  for (const options of [{ unsafe: 'SECRET' }, { unsafe: 0 }, { unsafe: null }, { unsafe: [false] },
    { unsafe: {} }, { unknown: true }, { 'bad-key': true }, { 'é': true }, { constructor: true }]) {
    assert.throws(() => resolve(manifest({ rust: pin(options) }), catalog()), (error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /rust/);
      assert.ok(!error.message.includes('SECRET'));
      return true;
    });
  }
});

test('own properties alone define names, releases and option keys', () => {
  const fixture = catalog();
  assert.throws(() => resolve(manifest({ rust: pin({ toString: true }) }), fixture), /rust/);
  // JSON keys that shadow Object.prototype remain ordinary own data.
  fixture.rust.versions['2.0.0'].options = JSON.parse('{"constructor":[false,true]}');
  assert.equal(resolve(manifest({ rust: pin({ constructor: true }) }), fixture).components.rust.constructor, true);
});

test('reject unknown requirements, missing defaults and cycles; ignore unreachable releases', () => {
  for (const requires of [{ missing: ['2.0.0'] }, { rust: ['2.0.0'] }]) {
    const fixture = catalog();
    fixture.rust.versions['2.0.0'].requires = requires;
    assert.throws(() => resolve(manifest({ rust: pin() }), fixture), /missing|rust/);
    assert.doesNotThrow(() => resolve(manifest(), fixture));
  }
  const fixture = catalog();
  fixture.rust.versions['2.0.0'].requires.go = ['2.0.0'];
  fixture.go.versions['2.0.0'].requires.rust = ['2.0.0'];
  assert.throws(() => resolve(manifest({ rust: pin() }), fixture), /cycle/);
  fixture.go.default = '3.0.0';
  assert.throws(() => resolve(manifest({ rust: pin() }), fixture), /go/);
  fixture.base.versions['9.0.0'] = release('unused', { missing: ['1.0.0'] });
  assert.doesNotThrow(() => resolve(manifest(), fixture));
});

test('conflicts reject in either direction, including implicit components', () => {
  for (const [source, target] of [['base', 'ci-local'], ['ci-local', 'base']]) {
    const fixture = catalog();
    fixture[source].versions['2.0.0'].conflicts = [target];
    assert.throws(() => resolve(manifest({ 'release-local': pin() }), fixture), /conflict/);
  }
});

test('reject duplicate, case alias and file/descendant paths, allowing shared directories', () => {
  for (const paths of [['a', 'a'], ['A', 'a'], ['A', 'a/b'], ['a/b/c', 'A/B']]) {
    const fixture = catalog();
    fixture.base.versions['2.0.0'].paths = paths;
    assert.throws(() => resolve(manifest(), fixture), /Path collision:/);
  }
  for (const path of ['.standards/base/check.mjs', '.STANDARDS/BASE/CHECK.MJS', '.standards/base', '.STANDARDS/base/check.mjs/child']) {
    const fixture = catalog();
    fixture.rust.versions['2.0.0'].paths = [path];
    assert.throws(() => resolve(manifest({ rust: pin() }), fixture), /Path collision:/);
  }
  const fixture = catalog();
  fixture.base.versions['2.0.0'].paths = ['shared/a', '__proto__'];
  fixture.rust.versions['2.0.0'].paths = ['SHARED/b', 'shared/ab'];
  const result = resolve(manifest({ rust: pin() }), fixture);
  assert.equal(Object.hasOwn(result.paths, '__proto__'), true);
  assert.deepEqual(Object.keys(result.paths), ['SHARED/b', '__proto__', 'shared/a', 'shared/ab']);
});
