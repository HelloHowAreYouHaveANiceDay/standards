import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { captureLegacyCustom } from '../src/legacy-baseline.mjs';
import { reviewMigration, revalidateMigration } from '../src/review-migration.mjs';
import { reviewPolicyInputs } from '../src/review-policy-inputs.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const legacy = JSON.stringify({ profiles: {
  base: '1.2.3', 'rust-base': '1.2.3', 'rust-unsafe': '1.2.3',
} });
function fixture(t, manifest = legacy, vendor = true, suite = true) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.review-migration-test-'));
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
  records.push(['AGENTS.md', 'PRIVATE guidance'], ['wrapper.sh', 'PRIVATE wrapper']);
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
  return [f.root, f.commit, ['wrapper.sh', 'missing', 'AGENTS.md', 'ci'], ...f.args, prior, target];
}
function freeze(value) {
  if (value && typeof value === 'object' && !ArrayBuffer.isView(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test('binds fresh metadata in helper order while retaining the complete private policy', (t) => {
  const f = fixture(t, null);
  const inputs = args(f, evidence(f), { base: mode('advisory', ['windows']), rust: mode() });
  const snapshot = clone(inputs);
  const repository = disk(f.root);
  freeze(inputs);
  const review = reviewMigration(...inputs);
  assert.equal(review instanceof Promise, false);
  assert.deepEqual(Object.keys(review), ['policy', 'custom', 'guidance', 'suites', 'signers']);
  assert.deepEqual(review.policy, reviewPolicyInputs(f.root, f.commit, ...inputs.slice(3)));
  assert.equal(review.policy.result.reduced, true);
  assert.equal(review.policy.result.preview.baseline.status, 'review');
  const captured = captureLegacyCustom(f.root, f.commit, inputs[2]);
  assert.deepEqual(review.custom, captured.files.map(({ path, status, mode, sha256 }) => ({ path, status, mode, sha256 })));
  assert.deepEqual(review.guidance, captured.guidance.files.map(({ path, status, sha256 }) => ({ path, status, sha256 })));
  for (const field of ['suites', 'signers']) {
    const { status, sha256 } = captured.guidance.ci[field];
    assert.deepEqual(review[field], { status, sha256 });
    assert.deepEqual(Object.keys(review[field]), ['status', 'sha256']);
  }
  for (const record of review.custom) assert.deepEqual(Object.keys(record), ['path', 'status', 'mode', 'sha256']);
  for (const record of review.guidance) assert.deepEqual(Object.keys(record), ['path', 'status', 'sha256']);
  assert.deepEqual(review.custom.find(({ path }) => path === 'missing'), { path: 'missing', status: 'missing', mode: null, sha256: null });
  assert.deepEqual(review.custom.find(({ path }) => path === 'ci'), { path: 'ci', status: 'wrong-type', mode: null, sha256: null });
  assert.equal(review.custom.find(({ path }) => path === 'wrapper.sh').sha256, digest('PRIVATE wrapper'));
  assert.equal(review.suites.status, 'declared');
  assert.deepEqual(review.signers, { status: 'missing', sha256: null });
  const metadata = JSON.stringify({ ...review, policy: undefined });
  assert.doesNotMatch(metadata, /PRIVATE|"(?:bytes|text|oid)":/i);
  assert.match(JSON.stringify(review.policy), /PRIVATE command/);
  const customAgent = review.custom.find(({ path }) => path === 'AGENTS.md');
  const guidanceAgent = review.guidance.find(({ path }) => path === 'AGENTS.md');
  assert.notEqual(customAgent, guidanceAgent);
  assert.equal(customAgent.sha256, guidanceAgent.sha256);
  const text = JSON.stringify(review);
  for (let i = 0; i < 2; i++) {
    const fresh = revalidateMigration(text, ...inputs);
    assert.deepEqual(fresh, review);
    assert.notEqual(fresh, review);
    for (const field of ['policy', 'custom', 'guidance', 'suites', 'signers']) assert.notEqual(fresh[field], review[field]);
    for (const field of ['custom', 'guidance']) fresh[field].forEach((record, j) => assert.notEqual(record, review[field][j]));
  }
  review.custom[0].status = 'mutation';
  review.guidance[0].sha256 = 'mutation';
  review.suites.status = 'mutation';
  assert.equal(JSON.stringify(reviewMigration(...inputs)), text);
  assert.deepEqual(clone(inputs), snapshot);
  assert.deepEqual(disk(f.root), repository);
});

test('path permutations match but dropping present or missing evidence invalidates review', (t) => {
  const f = fixture(t);
  const inputs = args(f);
  const review = reviewMigration(...inputs);
  const text = JSON.stringify(review);
  const permuted = [...inputs];
  permuted[2] = [...inputs[2]].reverse();
  assert.equal(JSON.stringify(reviewMigration(...permuted)), text);
  assert.deepEqual(revalidateMigration(text, ...permuted), review);
  for (const dropped of ['wrapper.sh', 'missing']) {
    const changed = [...inputs];
    changed[2] = inputs[2].filter((path) => path !== dropped);
    assert.throws(() => revalidateMigration(text, ...changed), /^Error: Unable to review migration$/);
    assert.deepEqual(revalidateMigration(JSON.stringify(reviewMigration(...changed)), ...changed), reviewMigration(...changed));
  }
});

test('all failures are fresh redacted errors with no writes, logging or input mutation', (t) => {
  const f = fixture(t);
  const valid = args(f);
  const text = JSON.stringify(reviewMigration(...valid));
  const invalid = [];
  for (const paths of [['wrapper.sh', 'wrapper.sh'], ['../PRIVATE'], null, Array(1), Array(17).fill('x')]) {
    const inputs = [...valid];
    inputs[2] = paths;
    invalid.push(inputs);
  }
  const badPin = [...valid];
  badPin[6] = { ...valid[6], sha256: 'SECRET' };
  invalid.push(badPin);
  const badCommit = [...valid];
  badCommit[1] = 'SECRET';
  invalid.push(badCommit);
  const badPolicy = [...valid];
  badPolicy[10] = { base: mode('PRIVATE'), rust: mode() };
  invalid.push(badPolicy);
  const calls = invalid.flatMap((inputs) => [() => reviewMigration(...inputs), () => revalidateMigration(text, ...inputs)]);
  for (const policy of [{ base: mode('advisory'), rust: mode() }, { base: mode('required', ['windows']), rust: mode() }]) {
    const changed = args(f, evidence(f, policy), policy);
    assert.deepEqual(reviewMigration(...changed).policy.result.checks, []);
    calls.push(() => revalidateMigration(text, ...changed));
  }
  for (const reviewed of [undefined, null, 1, {}, new String(text), ` ${text}`, `${text}\n`,
    JSON.stringify(JSON.parse(text), null, 2), 'SECRET', JSON.stringify({ ...JSON.parse(text), custom: [] })]) {
    calls.push(() => revalidateMigration(reviewed, ...valid));
  }
  const snapshot = clone([valid, invalid]);
  const repository = disk(f.root);
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) t.mock.method(console, method, () => assert.fail('unexpected logging'));
  for (const method of ['mkdtempSync', 'mkdirSync', 'writeFileSync', 'rmSync']) t.mock.method(fs, method, () => assert.fail('unexpected write'));
  try {
    const seen = new Set();
    for (const call of calls) {
      for (let i = 0; i < 2; i++) assert.throws(call, (error) => {
        assert.equal(Object.getPrototypeOf(error), Error.prototype);
        assert.equal(error.message, 'Unable to review migration');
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
