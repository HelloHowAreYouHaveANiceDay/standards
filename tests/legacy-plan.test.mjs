import test from 'node:test';
import assert from 'node:assert/strict';
import { planLegacy } from '../src/legacy-plan.mjs';

const plan = (profiles = {}, hasVendor = true, extra = {}) => planLegacy({
  profiles: { base: '1.2.3', ...profiles }, ...extra,
}, hasVendor);
const hasReason = (result, pattern) => assert.ok(result.reasons.some((reason) => pattern.test(reason)), JSON.stringify(result));

test('missing manifests distinguish empty and partial installations', () => {
  assert.deepEqual(planLegacy(undefined, false), { status: 'empty', sources: {}, components: {}, reasons: [] });
  assert.deepEqual(planLegacy(undefined, true), {
    status: 'review', sources: {}, components: {}, reasons: ['partial: vendored content without manifest'],
  });
});

test('malformed shapes short circuit all other review rules', () => {
  for (const manifest of [null, false, 0, '', [], {}, { profiles: null }, { profiles: [] },
    { profiles: 'bad' }, { profiles: 1 }, { profiles: false }, { profiles: null, kit: 0, schema: 2 }]) {
    for (const vendor of [false, true]) {
      const result = planLegacy(manifest, vendor);
      assert.equal(result.status, 'review');
      assert.deepEqual(result.sources, {});
      assert.deepEqual(result.components, {});
      assert.equal(result.reasons.length, 1);
      hasReason(result, /malformed/);
    }
  }
});

test('well-shaped empty profiles require base review, never fresh-project status', () => {
  assert.deepEqual(planLegacy({ profiles: {} }, true), {
    status: 'review', sources: {}, components: {}, reasons: ['base requires review'],
  });
});

test('present manifest without vendor still translates', () => {
  const result = plan({ 'go-strict': '3.2.1' }, false);
  assert.equal(result.status, 'review');
  assert.deepEqual(result.components, { base: {}, go: { mode: 'strict' } });
  assert.deepEqual(result.reasons, ['partial: manifest without vendored content']);
});

test('every passthrough retains exact pins and emits no target version', () => {
  const names = ['base', 'repo-gate', 'sdlc-docs', 'ci-local', 'release-local', 'c-base',
    'pwsh-base', 'python-base', 'ruby-base', 'analytics-web', 'logging', 'firebase-web',
    'stripe', 'mcp-connector', 'ui-kit', 'ui-audit', 'cost-table'];
  const profiles = Object.fromEntries(names.map((name) => [name, '0001.002.9999999999999999999999']));
  const result = planLegacy({ profiles, kit: ' ' }, true);
  assert.equal(result.status, 'mapped');
  assert.deepEqual(result.sources, profiles);
  assert.deepEqual(result.components, Object.fromEntries(names.map((name) => [name, {}])));
  assert.deepEqual(result.reasons, []);
});

for (const [name, group, option, value] of [
  ['go-base', 'go', 'mode', 'standard'], ['go-strict', 'go', 'mode', 'strict'],
  ['ts-base', 'typescript', 'preset', 'plain'], ['react-ts', 'typescript', 'preset', 'react'],
  ['vue-ts', 'typescript', 'preset', 'vue'], ['next-ts', 'typescript', 'preset', 'next'],
  ['astro-ts', 'typescript', 'preset', 'astro'],
]) {
  test(`maps ${name}`, () => {
    const result = plan({ [name]: '9.8.7' });
    assert.equal(result.status, 'mapped');
    assert.deepEqual(result.components, { base: {}, [group]: { [option]: value } });
    assert.equal(result.sources[name], '9.8.7');
  });
}

test('each variant conflict omits its group and retains sources and other mappings', () => {
  for (const [group, names] of [
    ['go', ['go-base', 'go-strict']],
    ['typescript', ['ts-base', 'react-ts', 'vue-ts', 'next-ts', 'astro-ts']],
  ]) {
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const profiles = { [names[i]]: '1.2.3', [names[j]]: '4.5.6', 'python-base': '1.1.1' };
        const result = plan(profiles);
        assert.equal(result.status, 'review');
        assert.ok(!Object.hasOwn(result.components, group));
        assert.deepEqual(result.components, { base: {}, 'python-base': {} });
        assert.deepEqual(result.sources, { base: '1.2.3', ...profiles });
        hasReason(result, new RegExp(`ambiguous.*${group}`));
      }
    }
  }
});

for (const [group, base, overlay, option] of [
  ['dotnet', 'dotnet-base', 'dotnet-addin', 'addin'],
  ['rust', 'rust-base', 'rust-unsafe', 'unsafe'],
  ['github-actions', 'gha-base', 'ci-base', 'selfHosted'],
]) {
  test(`${group} base, overlay and incomplete selections`, () => {
    for (const enabled of [false, true]) {
      const result = plan({ [base]: '2.0.0', ...(enabled ? { [overlay]: '3.0.0' } : {}) });
      assert.deepEqual(result.components[group], { [option]: enabled });
      assert.equal(result.status, group === 'github-actions' ? 'review' : 'mapped');
      if (group === 'github-actions') hasReason(result, /workflow/);
    }
    for (const basePin of [undefined, 'invalid']) {
      const result = plan({ [overlay]: '3.0.0', ...(basePin === undefined ? {} : { [base]: basePin }) });
      assert.equal(result.status, 'review');
      assert.ok(!Object.hasOwn(result.components, group));
      assert.equal(result.sources[overlay], '3.0.0');
      hasReason(result, new RegExp(`incomplete.*${group}.*${overlay}.*${base}`));
      if (group === 'github-actions') hasReason(result, /workflow/);
    }
    const invalidOverlay = plan({ [base]: '2.0.0', [overlay]: null });
    assert.deepEqual(invalidOverlay.components[group], { [option]: false });
    hasReason(invalidOverlay, new RegExp(`invalid pin: ${overlay}`));
  });
}

test('mixed languages coexist with independent options', () => {
  const result = plan({ 'go-base': '1.0.0', 'react-ts': '2.0.0', 'dotnet-base': '3.0.0',
    'dotnet-addin': '3.1.0', 'rust-base': '4.0.0', 'rust-unsafe': '4.1.0', 'python-base': '5.0.0' });
  assert.equal(result.status, 'mapped');
  assert.deepEqual(result.components, { base: {}, dotnet: { addin: true }, go: { mode: 'standard' },
    'python-base': {}, rust: { unsafe: true }, typescript: { preset: 'react' } });
});

test('invalid pins are omitted without coercion or participation in groups', () => {
  for (const pin of [null, true, 123, {}, [], '1.2', '1.2.3.4', '.2.3', '1..3', '1.2.',
    'v1.2.3', '1.2.3-beta', '1.2.3+build', '-1.2.3', ' 1.2.3', '1.2.3 ', '1.2.3\n',
    '1.2.3\r\n', '１.2.3', '1.٢.3']) {
    const result = plan({ 'go-base': pin, 'go-strict': '1.2.3' });
    assert.equal(result.status, 'review');
    assert.ok(!Object.hasOwn(result.sources, 'go-base'));
    assert.deepEqual(result.components.go, { mode: 'strict' });
    assert.deepEqual(result.reasons, ['invalid pin: go-base']);
  }
});

test('base missing, invalid and exactly 1.0.0 require review; other pins do not', () => {
  for (const profiles of [{}, { base: null }, { base: '1.0.0' }]) {
    const result = planLegacy({ profiles }, true);
    assert.equal(result.status, 'review');
    hasReason(result, /base requires review/);
    assert.equal(Object.hasOwn(result.sources, 'base'), profiles.base === '1.0.0');
    assert.equal(Object.hasOwn(result.components, 'base'), profiles.base === '1.0.0');
  }
  for (const pin of ['0.0.0', '01.0.0', '1.00.0', '1.0.00', '99999.0.0']) {
    assert.equal(plan({ base: pin }).status, 'mapped');
  }
});

test('kit is optional; only nonempty string values are accepted', () => {
  assert.equal(plan().status, 'mapped');
  assert.equal(plan({}, true, { kit: 'anything' }).status, 'mapped');
  for (const kit of ['', null, 1, true, {}, []]) {
    assert.deepEqual(plan({}, true, { kit }).reasons, ['invalid kit']);
  }
});

test('unsupported fields and names require review without echoing option values', () => {
  const result = plan({ unknown: '5.6.7' }, true, { schema: 2, options: { secret: 'DO NOT ECHO' }, other: 'PRIVATE' });
  assert.equal(result.status, 'review');
  assert.equal(result.sources.unknown, '5.6.7');
  assert.deepEqual(result.components, { base: {} });
  for (const key of ['schema', 'options', 'other']) hasReason(result, new RegExp(`unsupported manifest field: ${key}`));
  hasReason(result, /unsupported profile: unknown/);
  assert.doesNotMatch(JSON.stringify(result), /DO NOT ECHO|PRIVATE/);
});

test('release-local requires valid ci-local, retaining mapped evidence', () => {
  for (const ci of [{}, { 'ci-local': 'bad' }]) {
    const result = plan({ 'release-local': '1.0.0', ...ci });
    assert.equal(result.status, 'review');
    assert.deepEqual(result.components['release-local'], {});
    assert.equal(result.sources['release-local'], '1.0.0');
    hasReason(result, /release-local requires ci-local/);
  }
  assert.equal(plan({ 'release-local': '1.0.0', 'ci-local': '1.0.0' }).status, 'mapped');
});

test('special own keys survive safely and integer keys use JSON enumeration', () => {
  const manifest = JSON.parse('{"__proto__":"private","constructor":"private","profiles":{"__proto__":"1.2.3","constructor":"4.5.6","toString":"7.8.9","10":"1.2.3","2":"1.2.3","base":"1.2.3"}}');
  const result = planLegacy(manifest, true);
  assert.equal(Object.getPrototypeOf(result.sources), Object.prototype);
  assert.ok(Object.hasOwn(result.sources, '__proto__'));
  assert.equal(result.sources.__proto__, '1.2.3');
  assert.equal(result.sources.constructor, '4.5.6');
  assert.deepEqual(Object.keys(result.sources), ['2', '10', '__proto__', 'base', 'constructor', 'toString']);
  assert.deepEqual(result.components, { base: {} });
  for (const key of ['__proto__', 'constructor', 'toString']) hasReason(result, new RegExp(`unsupported profile: ${key}`));
  for (const key of ['__proto__', 'constructor']) hasReason(result, new RegExp(`unsupported manifest field: ${key}`));
  assert.equal({}.polluted, undefined);
});

test('reordered frozen inputs produce identical serialized reports and stay unchanged', () => {
  const freeze = (value) => {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  };
  const a = freeze({ profiles: { 'go-strict': '1.2.3', base: '1.0.0', 'go-base': '2.3.4',
    'react-ts': '3.4.5', unknown: '1.2.3', 'rust-base': '2.0.0', 'ci-base': '1.0.0' },
    schema: 2, options: { z: [1, 2], a: false }, kit: 'kit' });
  const b = freeze({ kit: 'kit', options: { a: false, z: [1, 2] }, schema: 2,
    profiles: Object.fromEntries(Object.entries(a.profiles).reverse()) });
  const before = JSON.stringify(a);
  const result = planLegacy(a, false);
  assert.equal(JSON.stringify(result), JSON.stringify(planLegacy(b, false)));
  assert.equal(JSON.stringify(a), before);
  assert.deepEqual(result.reasons, [...new Set(result.reasons)].sort());
  assert.deepEqual(Object.keys(result.sources), Object.keys(result.sources).sort());
  assert.deepEqual(Object.keys(result.components), Object.keys(result.components).sort());
  result.sources.base = 'changed';
  result.components.rust.unsafe = true;
  assert.equal(JSON.stringify(a), before);
  assert.equal(JSON.stringify(planLegacy(a, false)), JSON.stringify(planLegacy(b, false)));
});
