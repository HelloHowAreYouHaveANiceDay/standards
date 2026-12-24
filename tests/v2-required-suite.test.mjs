import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateManifest } from '../profiles/ci-local/1.9.0/.standards/ci-local/ci.mjs';
import { withRequiredGate } from '../src/v2-required-suite.mjs';

const gate = () => ({
  id: 'standards', required: true, os: 'any', timeout_min: 30,
  run: ['node .standards/check.mjs'],
});
const suite = (id) => ({ id, required: true, run: [`echo ${id}`] });
const manifest = (suites = [suite('test')]) => ({ schema: 'ci-local/1', os_required: 'any', suites });
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function independent(before, after) {
  if (before && typeof before === 'object') {
    assert.notEqual(before, after);
    for (const key of Object.keys(before)) independent(before[key], after[key]);
  }
}
function rejects(input) {
  const before = structuredClone(input);
  assert.throws(() => withRequiredGate(freeze(input)), (error) => {
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to generate required standards suite');
    assert.equal(Object.hasOwn(error, 'cause'), false);
    assert.deepEqual(Object.keys(error), []);
    return true;
  });
  assert.deepEqual(input, before);
}

for (const [stack, index] of [['node', 1], ['rust', 0], ['dotnet', 0], ['python-uv', 1], ['static-site', 1]]) {
  test(`inserts a valid independent gate in the released ${stack} template`, () => {
    const input = JSON.parse(readFileSync(new URL(
      `../profiles/ci-local/1.9.0/.standards/ci-local/templates/${stack}.json`, import.meta.url), 'utf8'));
    const before = structuredClone(input);
    assert.deepEqual(validateManifest(input), []);
    const output = withRequiredGate(freeze(input));
    const expected = structuredClone(before);
    expected.suites.splice(index, 0, gate());
    assert.deepEqual(output, expected);
    assert.deepEqual(input, before);
    assert.deepEqual(validateManifest(output), []);
    independent(input, { ...output, suites: output.suites.filter((s) => s.id !== 'standards') });
    const repeated = withRequiredGate(freeze(output));
    assert.deepEqual(repeated, output);
    independent(output, repeated);
  });
}

test('inserts after the last install or sync and preserves custom fields and commands', () => {
  for (const ids of [['sync', 'custom', 'install', 'test'], ['install', 'custom', 'sync', 'test'], ['custom', 'test']]) {
    const input = manifest(ids.map(suite));
    input.setup = ['echo prepare', 'echo ready'];
    input.metadata = { nested: [{ label: '.standards/check.mjs' }] };
    input.suites[1].run.push('node ci/custom-wrapper.mjs');
    input.suites[1].paths = ['src/**'];
    input.suites[1].custom = { nested: ['retained'] };
    const expected = structuredClone(input);
    const index = ids.includes('sync') ? 3 : 0;
    expected.suites.splice(index, 0, gate());
    const output = withRequiredGate(freeze(input));
    assert.deepEqual(output, expected);
    independent(input, { ...output, suites: output.suites.filter((s) => s.id !== 'standards') });
    assert.deepEqual(validateManifest(output), []);
  }
});

test('preserves an exact existing gate in any position, ignoring object key order', () => {
  for (const index of [0, 1, 2]) {
    const input = manifest([suite('install'), suite('test')]);
    input.suites.splice(index, 0, Object.fromEntries(Object.entries(gate()).reverse()));
    const output = withRequiredGate(freeze(input));
    assert.deepEqual(output, input);
    independent(input, output);
    assert.deepEqual(withRequiredGate(output), output);
  }
});

test('rejects invalid roots, invalid manifests and validator exceptions with a generic error', () => {
  for (const input of [null, false, 1, 'private input', [], {},
    { ...manifest(), schema: 'ci-local/2' }, { ...manifest(), suites: {} },
    manifest([]), manifest([null]), manifest([suite('test'), suite('test')]),
    { ...manifest(), os_required: [] }, { ...manifest(), setup: [''] },
    { ...manifest(), toolchain: { unknown: '1' } },
    manifest([{ ...suite('test'), required: 'true' }]),
    manifest([{ ...suite('test'), run: [1] }]),
    manifest([{ ...suite('test'), timeout_min: 0 }]),
    // The pinned validator throws when inspecting this malformed platform configuration.
    { ...manifest([null]), platform_paths: { linux: ['src/**'] } },
  ]) rejects(input);
});

test('rejects reserved ids, nonexact gates, command substrings and ambiguous gates', () => {
  const conflicts = [suite('standards'),
    { ...gate(), required: false }, { ...gate(), os: 'linux' },
    { ...gate(), timeout_min: 31 }, { ...gate(), extra: null },
    { ...gate(), run: ['node .standards/check.mjs', 'echo extra'] },
    { ...suite('custom'), run: ['echo prefix.standards/check.mjs.suffix'] },
    { ...suite('custom'), run: ['echo safe', 'node .standards/check.mjs --flag'] },
  ];
  const missingOs = gate();
  delete missingOs.os;
  conflicts.push(missingOs);
  for (const conflict of conflicts) {
    rejects(manifest([conflict]));
    rejects(manifest([gate(), conflict]));
  }
  rejects(manifest([gate(), gate()]));
  for (const suites of [[suite('test')], [gate()]]) {
    rejects({ ...manifest(suites), setup: ['echo safe', 'echo .standards/check.mjs.backup'] });
  }
});

test('only scans specified command fields with case-sensitive literal matching', () => {
  const input = manifest([{ ...suite('standards-gate-custom'),
    run: ['node .STANDARDS/check.mjs', 'node .standards/checkXmjs'],
    note: '.standards/check.mjs',
  }]);
  input.setup = ['node .standards/CHECK.mjs'];
  input.description = 'standards-gate .standards/check.mjs';
  const output = withRequiredGate(input);
  assert.deepEqual(output.suites, [gate(), ...input.suites]);
  assert.deepEqual(output.setup, input.setup);
});

test('accepts one required standards-gate unchanged as an independent copy', () => {
  const input = manifest([suite('install'), { ...suite('standards-gate'), custom: { values: ['kept'] } }, suite('test')]);
  const output = withRequiredGate(freeze(input));
  assert.deepEqual(output, input);
  independent(input, output);
  assert.deepEqual(withRequiredGate(output), output);
});

test('rejects optional, duplicate, conflicting or invalid standards-gate manifests', () => {
  const wrapper = suite('standards-gate');
  for (const required of [false, undefined, 'true']) rejects(manifest([{ ...wrapper, required }]));
  rejects(manifest([wrapper, wrapper]));
  rejects(manifest([wrapper, gate()]));
  rejects(manifest([wrapper, suite('standards')]));
  rejects(manifest([{ ...wrapper, run: ['node .standards/check.mjs'] }]));
  rejects(manifest([wrapper, { ...suite('other'), run: ['node .standards/check.mjs'] }]));
  rejects({ ...manifest([wrapper]), setup: ['node .standards/check.mjs'] });
  rejects({ ...manifest([wrapper]), schema: 'bad' });
  rejects(manifest([{ ...wrapper, timeout_min: 0 }]));
});
