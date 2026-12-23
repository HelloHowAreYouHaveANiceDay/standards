import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { reviewMigration } from '../src/review-migration.mjs';
import { reviewEnforcement, revalidateEnforcement } from '../src/review-enforcement.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const legacy = JSON.stringify({ profiles: {
  base: '1.2.3', 'rust-base': '1.2.3', 'rust-unsafe': '1.2.3',
} });
function fixture(t, manifest = legacy, vendor = true, suite = true) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.review-enforcement-test-'));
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

const snapshots = (f) => ({ commit: f.commit, rules: 'abc', protection: 'PRIVATE protection\n', bypass: ' 🔒 ' });

function permutations(values) {
  if (values.length === 0) return [[]];
  return values.flatMap((value, i) => permutations(values.filter((_, j) => i !== j)).map((rest) => [value, ...rest]));
}

test('binds exact redacted digests in fixed order and preserves migration and sources', (t) => {
  const f = fixture(t, null);
  const inputs = args(f);
  const supplied = snapshots(f);
  const before = clone([supplied, inputs]);
  const repository = disk(f.root);
  freeze(supplied);
  freeze(inputs);
  const result = reviewEnforcement(supplied, ...inputs);
  assert.equal(result instanceof Promise, false);
  assert.deepEqual(Object.keys(result), ['migration', 'enforcement']);
  assert.deepEqual(Object.keys(result.enforcement), ['rules', 'protection', 'bypass']);
  assert.deepEqual(result.migration, reviewMigration(...inputs));
  assert.match(JSON.stringify(result.migration), /live-rules-unverified/);
  assert.deepEqual(result.enforcement, {
    rules: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    protection: digest(supplied.protection), bypass: digest(supplied.bypass),
  });
  assert.doesNotMatch(JSON.stringify(result.enforcement), /PRIVATE|protection\\n|🔒/);
  const text = JSON.stringify(result);
  for (const keys of permutations(Object.keys(supplied))) {
    const permuted = Object.fromEntries(keys.map((key) => [key, supplied[key]]));
    assert.equal(JSON.stringify(reviewEnforcement(permuted, ...inputs)), text);
  }
  const fresh = revalidateEnforcement(text, supplied, ...inputs);
  assert.deepEqual(fresh, result);
  assert.notEqual(fresh, result);
  assert.notEqual(fresh.migration, result.migration);
  assert.notEqual(fresh.enforcement, result.enforcement);
  result.enforcement.rules = 'edited';
  assert.equal(JSON.stringify(reviewEnforcement(supplied, ...inputs)), text);
  assert.deepEqual(clone([supplied, inputs]), before);
  assert.deepEqual(disk(f.root), repository);
});

test('preserves unknowns, opaque whitespace and the inclusive multibyte byte limit', (t) => {
  const f = fixture(t);
  const inputs = args(f);
  const limit = '😀'.repeat(1048576 / 4);
  for (const values of [
    { rules: null, protection: null, bypass: null },
    { rules: ' \n\t', protection: null, bypass: '\u0000' },
    { rules: limit, protection: 'é'.repeat(1048576 / 2), bypass: '\ufffd' },
  ]) {
    const supplied = { commit: f.commit, ...values };
    const result = reviewEnforcement(supplied, ...inputs);
    assert.deepEqual(result.migration, reviewMigration(...inputs));
    for (const key of ['rules', 'protection', 'bypass']) {
      assert.equal(result.enforcement[key], values[key] === null ? null : digest(values[key]));
    }
    assert.match(JSON.stringify(result.migration), /live-rules-unverified/);
    assert.deepEqual(revalidateEnforcement(JSON.stringify(result), supplied, ...inputs), result);
  }
});

test('rejects invalid envelopes, fields and snapshots with fresh redacted errors', (t) => {
  const f = fixture(t);
  const inputs = args(f);
  const supplied = snapshots(f);
  const text = JSON.stringify(reviewEnforcement(supplied, ...inputs));
  const invalid = [null, [], 1, 'PRIVATE', Object.create(null),
    { ...supplied, extra: 'PRIVATE' }, { ...supplied, [Symbol('PRIVATE')]: null },
    { ...supplied, commit: `${f.commit}\n` }, { ...supplied, commit: new String(f.commit) }];
  for (const key of Object.keys(supplied)) {
    const missing = { ...supplied };
    delete missing[key];
    invalid.push(missing);
  }
  for (const key of ['rules', 'protection', 'bypass']) {
    for (const value of [undefined, '', 0, true, [], {}, new String('abc'),
      '\ud800', '\udc00', 'x\ud800y', '\ud800\ud800\udc00', '\ud800\udc00\udc00',
      '😀'.repeat(1048576 / 4) + 'a', 'a'.repeat(1048577)]) {
      invalid.push({ ...supplied, [key]: value });
    }
  }
  const badMigration = [...inputs];
  badMigration[2] = ['../PRIVATE'];
  const calls = invalid.flatMap((value) => [
    () => reviewEnforcement(value, ...inputs), () => revalidateEnforcement(text, value, ...inputs),
  ]);
  calls.push(() => reviewEnforcement(supplied, ...badMigration),
    () => revalidateEnforcement(text, supplied, ...badMigration));
  const repository = disk(f.root);
  const before = clone([supplied, inputs]);
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) t.mock.method(console, method, () => assert.fail('unexpected logging'));
  for (const method of ['mkdtempSync', 'mkdirSync', 'writeFileSync', 'rmSync']) t.mock.method(fs, method, () => assert.fail('unexpected write'));
  try {
    const seen = new Set();
    for (const call of calls) {
      for (let i = 0; i < 2; i++) assert.throws(call, (error) => {
        assert.equal(Object.getPrototypeOf(error), Error.prototype);
        assert.equal(error.message, 'Unable to review enforcement');
        assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
        assert.doesNotMatch(error.stack, /PRIVATE/);
        assert.equal(seen.has(error), false);
        seen.add(error);
        return true;
      });
    }
    assert.deepEqual(clone([supplied, inputs]), before);
    assert.deepEqual(disk(f.root), repository);
  } finally {
    t.mock.restoreAll();
  }
});

test('invalidates exact review text on evidence, migration paths or review edits', (t) => {
  const f = fixture(t);
  const inputs = args(f);
  const supplied = snapshots(f);
  const result = reviewEnforcement(supplied, ...inputs);
  const text = JSON.stringify(result);
  const fails = (reviewed, value = supplied, migration = inputs) =>
    assert.throws(() => revalidateEnforcement(reviewed, value, ...migration), /^Error: Unable to review enforcement$/);
  for (const key of ['rules', 'protection', 'bypass']) {
    for (const value of [null, `${supplied[key]} `, `${supplied[key]}\n`, 'changed']) {
      fails(text, { ...supplied, [key]: value });
    }
    const unknown = { ...supplied, [key]: null };
    fails(JSON.stringify(reviewEnforcement(unknown, ...inputs)), supplied);
  }
  for (const reviewed of [undefined, null, 1, {}, new String(text), ` ${text}`, `${text}\n`,
    JSON.stringify(result, null, 2), 'PRIVATE', JSON.stringify({ ...result, enforcement: {} }),
    JSON.stringify({ enforcement: result.enforcement, migration: result.migration })]) fails(reviewed);
  const changed = [...inputs];
  changed[2] = inputs[2].filter((value) => value !== 'missing');
  fails(text, supplied, changed);
  const permuted = [...inputs];
  permuted[2] = [...inputs[2]].reverse();
  assert.deepEqual(revalidateEnforcement(text, supplied, ...permuted), result);
});
