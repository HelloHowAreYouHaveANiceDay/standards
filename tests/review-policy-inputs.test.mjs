import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { previewLegacyPolicy } from '../src/preview-legacy-policy.mjs';
import { reviewPolicyInputs, revalidatePolicyInputs } from '../src/review-policy-inputs.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const legacy = JSON.stringify({ profiles: {
  base: '1.2.3', 'rust-base': '1.2.3', 'rust-unsafe': '1.2.3',
} });
function fixture(t, manifest = legacy, vendor = true, suite = true) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.review-policy-inputs-test-'));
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
function args(f, prior = evidence(f), target = prior.policy) {
  return [f.root, f.commit, ...f.args, prior, target];
}
function freeze(value) {
  if (value && typeof value === 'object' && !ArrayBuffer.isView(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test('binds complete ordered fresh policies and preserves the helper result and inputs', (t) => {
  const f = fixture(t);
  const prior = evidence(f, { rust: mode(), removed: mode('advisory', ['windows']), constructor: mode() });
  const target = { rust: mode('advisory', ['windows']), constructor: mode(), base: mode() };
  f.args[4].checks = Object.keys(target).sort();
  const inputs = args(f, prior, target);
  const snapshot = clone(inputs);
  const repository = disk(f.root);
  freeze(inputs);
  const reviewed = reviewPolicyInputs(...inputs);
  assert.equal(reviewed instanceof Promise, false);
  assert.deepEqual(Object.keys(reviewed), ['result', 'before', 'after']);
  assert.deepEqual(reviewed.result, previewLegacyPolicy(...inputs));
  assert.deepEqual(reviewed.before, [
    { id: 'constructor', severity: 'required', hosts: ['macos', 'windows'] },
    { id: 'removed', severity: 'advisory', hosts: ['windows'] },
    { id: 'rust', severity: 'required', hosts: ['macos', 'windows'] },
  ]);
  assert.deepEqual(reviewed.after, [
    { id: 'base', severity: 'required', hosts: ['macos', 'windows'] },
    { id: 'constructor', severity: 'required', hosts: ['macos', 'windows'] },
    { id: 'rust', severity: 'advisory', hosts: ['windows'] },
  ]);
  for (const record of [...reviewed.before, ...reviewed.after]) {
    assert.deepEqual(Object.keys(record), ['id', 'severity', 'hosts']);
  }
  assert.notEqual(reviewed.before[0], reviewed.after[1]);
  assert.notEqual(reviewed.before[0].hosts, prior.policy.constructor.hosts);
  assert.notEqual(reviewed.after[1].hosts, target.constructor.hosts);
  const text = JSON.stringify(reviewed);
  for (let i = 0; i < 2; i++) {
    const fresh = revalidatePolicyInputs(text, ...inputs);
    assert.deepEqual(fresh, reviewed);
    assert.notEqual(fresh, reviewed);
    assert.notEqual(fresh.before[0].hosts, reviewed.before[0].hosts);
    assert.equal(fresh.result.reduced, true);
  }
  reviewed.before[0].hosts.push('mutation');
  reviewed.after[0].severity = 'mutation';
  assert.equal(JSON.stringify(reviewPolicyInputs(...inputs)), text);
  assert.deepEqual(clone(inputs), snapshot);
  assert.deepEqual(disk(f.root), repository);
});

test('policy key, mode key and host permutations have identical review text', (t) => {
  const f = fixture(t);
  const inputs = args(f);
  const original = JSON.stringify(reviewPolicyInputs(...inputs));
  const permuted = { rust: { hosts: ['windows', 'macos'], severity: 'required' },
    base: { hosts: ['windows', 'macos'], severity: 'required' } };
  const changed = args(f, { ...inputs[8], policy: permuted }, permuted);
  assert.equal(JSON.stringify(reviewPolicyInputs(...changed)), original);
  assert.deepEqual(revalidatePolicyInputs(original, ...changed), reviewPolicyInputs(...inputs));
  assert.deepEqual(reviewPolicyInputs(...inputs).result.checks, []);
});

test('changing both identical policies invalidates review even with empty deltas', (t) => {
  const f = fixture(t);
  const old = JSON.stringify(reviewPolicyInputs(...args(f)));
  for (const policy of [
    { base: mode('advisory'), rust: mode() },
    { base: mode('required', ['windows']), rust: mode() },
  ]) {
    const inputs = args(f, evidence(f, policy), policy);
    const fresh = reviewPolicyInputs(...inputs);
    assert.deepEqual(fresh.result.checks, []);
    assert.equal(fresh.result.reduced, false);
    assert.throws(() => revalidatePolicyInputs(old, ...inputs), /Unable to review migration policies/);
    assert.deepEqual(revalidatePolicyInputs(JSON.stringify(fresh), ...inputs), fresh);
  }
});

test('revalidation retains unresolved missing-manifest vendor reasons and reductions', (t) => {
  const f = fixture(t, null, true);
  const inputs = args(f, evidence(f), { base: mode('advisory', ['windows']), rust: mode() });
  const review = reviewPolicyInputs(...inputs);
  assert.deepEqual(review.result, previewLegacyPolicy(...inputs));
  assert.equal(review.result.preview.baseline.status, 'review');
  assert.equal(review.result.preview.mapping.status, 'review');
  assert.equal(review.result.reduced, true);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(revalidatePolicyInputs(JSON.stringify(review), ...inputs), review);
  }
});

test('all failures produce fresh redacted plain errors without writes, logging or input mutation', (t) => {
  const f = fixture(t);
  const valid = args(f);
  const text = JSON.stringify(reviewPolicyInputs(...valid));
  const invalid = [];
  for (const index of [8, 9]) {
    for (const hosts of [[], ['PRIVATE'], ['macos', 'macos'], null, 'windows']) {
      const inputs = [...valid];
      const policy = { base: mode('required', hosts), rust: mode() };
      inputs[index] = index === 8 ? { ...valid[8], policy } : policy;
      invalid.push(inputs);
    }
  }
  const pin = [...valid];
  pin[5] = { ...pin[5], sha256: 'PRIVATE' };
  invalid.push(pin);
  const badCommit = [...valid];
  badCommit[1] = 'SECRET';
  badCommit[8] = { ...valid[8], commit: 'SECRET' };
  invalid.push(badCommit);
  const badCatalog = [...valid];
  badCatalog[3] = Buffer.from('SECRET');
  invalid.push(badCatalog);
  const calls = invalid.flatMap((inputs) => [
    () => reviewPolicyInputs(...inputs), () => revalidatePolicyInputs(text, ...inputs),
  ]);
  for (const reviewed of [undefined, null, 1, {}, new String(text), ` ${text}`, `${text}\n`,
    JSON.stringify(JSON.parse(text), null, 2), 'SECRET',
    JSON.stringify({ before: JSON.parse(text).before, result: JSON.parse(text).result, after: JSON.parse(text).after })]) {
    calls.push(() => revalidatePolicyInputs(reviewed, ...valid));
  }
  const snapshot = clone([valid, invalid]);
  const repository = disk(f.root);
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
    t.mock.method(console, method, () => assert.fail('unexpected logging'));
  }
  for (const method of ['mkdtempSync', 'mkdirSync', 'writeFileSync', 'rmSync']) {
    t.mock.method(fs, method, () => assert.fail('unexpected write'));
  }
  try {
    const seen = new Set();
    for (const call of calls) {
      for (let i = 0; i < 2; i++) assert.throws(call, (error) => {
        assert.equal(Object.getPrototypeOf(error), Error.prototype);
        assert.equal(error.message, 'Unable to review migration policies');
        assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
        assert.doesNotMatch(error.stack, /SECRET|PRIVATE/);
        assert.equal(seen.has(error), false);
        seen.add(error);
        return true;
      });
    }
    assert.deepEqual(clone([valid, invalid]), snapshot);
    assert.deepEqual(disk(f.root), repository);
  } finally {
    t.mock.restoreAll();
  }
});
