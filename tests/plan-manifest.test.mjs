import assert from 'node:assert/strict';
import test from 'node:test';
import { planManifest } from '../src/plan-manifest.mjs';
import { planBlobs } from '../src/plan-blobs.mjs';
import { resolve } from '../src/resolve.mjs';

const pin = (options = {}) => ({ version: '2.0.0', ...options });
const selection = () => ({ schema: 2, components: { base: pin(), app: pin() } });
const entry = (name, requires = {}, options = {}) => ({
  default: '2.0.0', versions: { '2.0.0': {
    requires, options, conflicts: [], paths: [`.standards/${name}/check.mjs`],
  } },
});
const catalog = () => ({
  base: entry('base'),
  app: entry('app', { helper: ['2.0.0'] }, {
    zoo: ['雪🙂\n"'], alpha: ['default', 'explicit'], Alpha: ['upper'],
  }),
  helper: entry('helper', { base: ['2.0.0'] }),
});
const record = (bytes = Buffer.from('opaque'), mode = '100644') =>
  ({ path: '.standards.json', mode, bytes });

function rejected(run) {
  let previous;
  for (let i = 0; i < 2; i++) {
    assert.throws(run, (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to plan manifest');
      assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
      assert.notEqual(error, previous);
      assert.ok(!error.stack.includes('SECRET'));
      previous = error;
      return true;
    });
  }
}

test('insertion reports complete resolution but serializes only explicit selections and fields', () => {
  const manifest = selection();
  const fixture = catalog();
  const result = planManifest(null, manifest, fixture);
  assert.deepEqual(Object.keys(result), ['resolved', 'after', 'plan']);
  assert.deepEqual(result.resolved, resolve(manifest, fixture));
  assert.deepEqual(result.resolved.added, ['helper']);
  assert.equal(result.resolved.components.app.alpha, 'default');
  const bytes = Buffer.from('{\n  "schema": 2,\n  "components": {\n    "app": {\n      "version": "2.0.0"\n    },\n    "base": {\n      "version": "2.0.0"\n    }\n  }\n}\n');
  assert.deepEqual(result.after, record(bytes));
  assert.deepEqual(result.plan, planBlobs([], [record(bytes)]));
  assert.equal(result.plan[0].before, null);
});

test('replaces opaque bytes and preserves executable mode without parsing the baseline', () => {
  for (const bytes of [Buffer.from([0, 255, 128]), Buffer.from('{broken'),
    Buffer.from('{"profiles":{"base":"1.0.0"}}')]) {
    const before = record(bytes, '100755');
    const result = planManifest(before, selection(), catalog());
    assert.equal(result.after.mode, '100755');
    assert.deepEqual(result.plan, planBlobs([before], [result.after]));
    assert.equal(result.plan.length, 1);
  }
});

test('retains explicitly selected dependencies and explicitly supplied default values', () => {
  const manifest = selection();
  manifest.components.helper = pin();
  manifest.components.app.alpha = 'default';
  const result = planManifest(null, manifest, catalog());
  assert.deepEqual(result.resolved.added, []);
  assert.deepEqual(JSON.parse(result.after.bytes.toString('utf8')), manifest);
});

test('canonical bytes sort components and explicit options by default JS sort with version first', () => {
  const manifest = selection();
  manifest.components.app = { zoo: '雪🙂\n"', alpha: 'explicit', version: '2.0.0', Alpha: 'upper' };
  const reordered = { components: {
    app: { Alpha: 'upper', version: '2.0.0', alpha: 'explicit', zoo: '雪🙂\n"' },
    base: pin(),
  }, schema: 2 };
  const first = planManifest(null, manifest, catalog());
  const second = planManifest(null, reordered, catalog());
  assert.deepEqual(first, second);
  const value = { schema: 2, components: {
    app: { version: '2.0.0', Alpha: 'upper', alpha: 'explicit', zoo: '雪🙂\n"' }, base: pin(),
  } };
  assert.deepEqual(first.after.bytes, Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8'));
  const before = record(Buffer.from(JSON.stringify(reordered)));
  assert.equal(planManifest(before, manifest, catalog()).plan.length, 1);
  assert.deepEqual(planManifest(first.after, manifest, catalog()).plan, []);
});

test('does not mutate inputs and returns fresh independent records and buffers', () => {
  const freeze = (value) => {
    if (value && typeof value === 'object' && !Buffer.isBuffer(value)) {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  };
  const before = freeze(record());
  const manifest = freeze(selection());
  const fixture = freeze(catalog());
  const snapshot = structuredClone([before, manifest, fixture]);
  const first = planManifest(before, manifest, fixture);
  const second = planManifest(before, manifest, fixture);
  assert.deepEqual(first, second);
  assert.notEqual(first.after, before);
  assert.notEqual(first.after, second.after);
  assert.notEqual(first.after.bytes, second.after.bytes);
  assert.notEqual(first.after.bytes, before.bytes);
  first.after.bytes.fill(0);
  first.resolved.components.app.alpha = 'changed';
  first.plan[0].after.mode = 'changed';
  assert.deepEqual(structuredClone([before, manifest, fixture]), snapshot);
  assert.deepEqual(second, planManifest(before, manifest, fixture));
});

test('rejects wrong paths and malformed records using the blob planner contract', () => {
  for (const before of [undefined, [], false, 'SECRET', {},
    { ...record(), path: 'other.json' }, { ...record(), path: './.standards.json' },
    { ...record(), path: '.standards.json\n' }, { ...record(), extra: 'SECRET' },
    { path: '.standards.json', mode: '100644' },
    { path: '.standards.json', bytes: Buffer.alloc(0) },
    { ...record(), mode: '120000' }, { ...record(), mode: 100644 },
    { ...record(), bytes: 'SECRET' }, { ...record(), bytes: new Uint8Array() },
    Object.assign(Object.create({ secret: 'SECRET' }), record())]) {
    rejected(() => planManifest(before, selection(), catalog()));
  }
  const before = Object.assign(Object.create(null), record());
  assert.equal(planManifest(before, selection(), catalog()).plan.length, 1);
});

test('redacts resolution failures including invalid and legacy selections', () => {
  for (const manifest of [null, {}, { profiles: { base: '1.0.0' } },
    { ...selection(), schema: 1 }, { schema: 2, components: {} },
    { schema: 2, components: { base: pin(), SECRET: pin() } },
    { schema: 2, components: { base: { version: 'SECRET' } } },
    { schema: 2, components: { base: pin(), app: pin({ alpha: 'SECRET' }) } }]) {
    rejected(() => planManifest(null, manifest, catalog()));
  }
  const fixture = catalog();
  fixture.app.versions['2.0.0'].requires.helper = ['9.0.0'];
  rejected(() => planManifest(null, selection(), fixture));
});
