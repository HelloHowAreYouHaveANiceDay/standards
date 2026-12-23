import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { previewLegacy } from '../src/preview-legacy.mjs';
import { previewLegacyPolicy } from '../src/preview-legacy-policy.mjs';
import { previewPolicy } from '../src/preview-policy.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const legacy = JSON.stringify({ profiles: {
  base: '1.2.3', 'rust-base': '1.2.3', 'rust-unsafe': '1.2.3',
} });
function fixture(t, manifest = legacy, vendor = true, suite = true) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.preview-legacy-policy-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  const git = (args, input) => fixtureGit(args, { cwd: root, env, input, encoding: 'utf8' });
  git(['init', '--quiet', '--object-format=sha1']);
  const tree = (records) => git(['mktree'], records.map(([name, bytes, type = 'blob']) =>
    `${type === 'tree' ? '040000' : '100644'} ${type} ${type === 'tree' ? bytes : fixtureBlob(root, git, bytes)}\t${name}\n`).join(''));
  const records = [];
  if (manifest !== null) records.push(['.standards.json', manifest]);
  if (vendor) records.push(['.standards', tree([['old', 'inert']]), 'tree']);
  if (suite) records.push(['ci', tree([['suites.json', JSON.stringify({
    schema: 'ci-local/1', os_required: 'any', suites: [
      { id: 'test', required: false, run: ['inert PRIVATE command'] },
    ],
  })]]), 'tree']);
  const commit = git(['commit-tree', tree(records)], 'preview fixture\n');
  const catalog = Object.fromEntries(['base', 'rust'].map((name) => [name, {
    default: '2.0.0', versions: { '2.0.0': {
      paths: [`.standards/${name}/data`], requires: {}, conflicts: [],
      options: name === 'rust' ? { unsafe: [false, true] } : {},
    } },
  }]));
  const bytes = Buffer.from(JSON.stringify(catalog));
  const revision = 'a'.repeat(40);
  const pin = { revision, sha256: digest(bytes) };
  const payload = ['base', 'rust'].map((name) => ({ path: `.standards/${name}/data`, bytes: Buffer.from('inert') }));
  const expected = { ...pin, checks: ['base', 'rust'], files: payload.map(({ path, bytes }) => ({
    path, type: 'file', sha256: digest(bytes),
  })) };
  const target = { schema: 2, components: { base: { version: '2.0.0' }, rust: { version: '2.0.0' } } };
  return { root, commit, git, catalog, args: [target, bytes, revision, pin, expected, payload] };
}
function disk(root) {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => entry.isDirectory() ? walk(path.join(dir, entry.name))
      : [[path.relative(root, path.join(dir, entry.name)), fs.statSync(path.join(dir, entry.name)).mode,
        fs.readFileSync(path.join(dir, entry.name))]]);
  return walk(root);
}

const mode = (severity = 'required', hosts = ['macos', 'windows']) => ({ severity, hosts });
const clone = (value) => structuredClone(value);
function evidence(f, policy = { base: mode(), rust: mode() }) {
  return { commit: f.commit, checks: Object.keys(policy).sort(), policy };
}
function run(f, prior, target) {
  return previewLegacyPolicy(f.root, f.commit, ...f.args, prior, target);
}
function policyPreview(f, policy) {
  return { installation: { manifest: f.args[0], catalog: f.catalog,
    expected: { ...f.args[4], checks: Object.keys(policy).sort() } }, policy };
}
function freeze(value) {
  if (value && typeof value === 'object' && !ArrayBuffer.isView(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test('pairs exact pinned preview with ordered policy deltas and preserves inputs and repository', (t) => {
  const f = fixture(t);
  const prior = evidence(f, { removed: mode('advisory', ['windows']),
    rust: mode(), constructor: mode('advisory', ['macos']) });
  const target = { base: mode(), constructor: mode(), rust: mode('advisory', ['windows']) };
  f.args[4].checks = Object.keys(target).sort();
  freeze([f.args, prior, target]);
  const inputs = clone([f.args, prior, target]);
  const before = disk(f.root);
  const result = run(f, prior, target);
  assert.equal(result instanceof Promise, false);
  assert.deepEqual(Object.keys(result), ['preview', 'checks', 'reduced']);
  assert.deepEqual(result, { preview: previewLegacy(f.root, f.commit, ...f.args),
    checks: previewPolicy(policyPreview(f, prior.policy), policyPreview(f, target)).checks, reduced: true });
  assert.deepEqual(result.checks.map(({ id, reduced }) => [id, reduced]),
    [['base', false], ['constructor', false], ['removed', true], ['rust', true]]);
  assert.deepEqual(run(f, prior, target), result);
  result.checks[0].after.hosts.push('mutation');
  assert.notDeepEqual(run(f, prior, target), result);
  assert.deepEqual(clone([f.args, prior, target]), inputs);
  assert.deepEqual(disk(f.root), before);
});

test('retains missing-manifest vendor review and handles unchanged, host loss and severity alone', (t) => {
  const f = fixture(t, null, true);
  for (const [target, reduced] of [
    [{ base: mode('required', ['windows', 'macos']), rust: mode() }, false],
    [{ base: mode('advisory'), rust: mode() }, true],
    [{ base: mode('required', ['windows']), rust: mode() }, true],
  ]) {
    const prior = evidence(f);
    const result = run(f, prior, target);
    assert.deepEqual(result.preview, previewLegacy(f.root, f.commit, ...f.args));
    assert.equal(result.preview.baseline.status, 'review');
    assert.equal(result.preview.mapping.status, 'review');
    assert.deepEqual(result.checks, previewPolicy(policyPreview(f, prior.policy), policyPreview(f, target)).checks);
    assert.equal(result.reduced, reduced);
    if (!reduced) assert.deepEqual(result.checks, []);
  }
});

test('rejects invalid evidence and helper failures with fresh redacted errors, no writes or logging', (t) => {
  const f = fixture(t);
  const valid = evidence(f);
  const target = clone(valid.policy);
  const cases = [];
  const addPrior = (prior) => cases.push([f.root, f.commit, ...f.args, prior, target]);
  for (const prior of [undefined, null, [], 1, 'SECRET', {},
    { ...valid, extra: 'SECRET' }, { checks: valid.checks, policy: target },
    { ...valid, commit: 'SECRET' }, { commit: f.commit, policy: target },
    { commit: f.commit, checks: valid.checks }]) addPrior(prior);
  for (const checks of [null, 'base', [], ['rust', 'base'], ['base', 'base'],
    ['Base'], ['base\n'], ['bad_id'], [1], ['']]) addPrior({ ...valid, checks });
  const badPolicies = [null, [], 1, 'SECRET', {}, { base: mode() },
    { ...target, extra: mode() }];
  for (const bad of [null, [], {}, 'required', { severity: 'required' }, { hosts: ['macos'] },
    { ...mode(), extra: 'SECRET' }, mode('Required'), mode(null), mode(1),
    mode('required', []), mode('required', ['linux']), mode('required', ['macos', 'macos']),
    mode('required', ['windows', 'windows']), mode('required', ['macos', 'Windows']),
    mode('required', ['macos ']), mode('required', [null]), mode('required', 'macos'),
    mode('required', null)]) badPolicies.push({ ...target, base: bad });
  for (const policy of badPolicies) {
    addPrior({ ...valid, policy });
    cases.push([f.root, f.commit, ...f.args, valid, policy]);
  }
  addPrior({ ...valid, checks: ['constructor'], policy: {} });
  const constructorArgs = [...f.args];
  constructorArgs[4] = { ...f.args[4], checks: ['constructor'] };
  cases.push([f.root, f.commit, ...constructorArgs, valid, {}]);
  const badPin = [...f.args];
  badPin[3] = { ...f.args[3], sha256: 'b'.repeat(64) };
  cases.push([f.root, f.commit, ...badPin, valid, target]);
  cases.push([f.root, 'SECRET', ...f.args, { ...valid, commit: 'SECRET' }, target]);
  const before = disk(f.root);
  const inputs = clone(cases);
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
    t.mock.method(console, method, () => assert.fail('unexpected logging'));
  }
  for (const method of ['mkdtempSync', 'mkdirSync', 'writeFileSync', 'rmSync']) {
    t.mock.method(fs, method, () => assert.fail('unexpected write'));
  }
  try {
    for (const args of cases) {
      let previous;
      for (let i = 0; i < 2; i++) assert.throws(() => previewLegacyPolicy(...args), (error) => {
        assert.equal(Object.getPrototypeOf(error), Error.prototype);
        assert.equal(error.message, 'Unable to preview legacy policy');
        assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
        assert.notEqual(error, previous);
        assert.doesNotMatch(error.stack, /SECRET|PRIVATE/);
        previous = error;
        return true;
      });
    }
    assert.deepEqual(clone(cases), inputs);
    assert.deepEqual(disk(f.root), before);
  } finally {
    t.mock.restoreAll();
  }
});
