import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { reviewEnforcement } from '../src/review-enforcement.mjs';
import { requireMappedPolicy } from '../src/require-mapped-policy.mjs';
import { revalidateMigrationRequest } from '../src/migration-request.mjs';
import { requireCleanBaseline } from '../src/legacy-baseline.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const legacy = JSON.stringify({ profiles: {
  base: '1.2.3', 'rust-base': '1.2.3', 'rust-unsafe': '1.2.3',
} });
function fixture(t, manifest = legacy, vendor = true, suite = true) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.require-mapped-policy-test-'));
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
  git(['update-ref', 'HEAD', commit]);
  git(['reset', '--hard', commit]);
  assert.equal(requireCleanBaseline(root, commit), true);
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
  const target = { schema: 2, components: { base: { version: '2.0.0' }, rust: { version: '2.0.0', unsafe: true } } };
  return { root, commit, git, catalog, args: [target, bytes, revision, pin, expected, payload] };
}
function disk(root) {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => entry.isDirectory() ? walk(path.join(dir, entry.name))
      : [[path.relative(root, path.join(dir, entry.name)), fs.statSync(path.join(dir, entry.name)).mode,
        fs.readFileSync(path.join(dir, entry.name))]]);
  return walk(root);
}

const script = fileURLToPath(new URL('../scripts/standards-v2.mjs', import.meta.url));
const limit = 16777216;
function request(f) {
  const [manifest, catalog, revision, pin, expected, payload] = f.args;
  const policy = Object.fromEntries(['base', 'rust'].map((id) =>
    [id, { severity: 'required', hosts: ['macos', 'windows'] }]));
  return {
    evidence: { commit: f.commit, rules: 'PRIVATE rules', protection: 'PRIVATE 🔒', bypass: null },
    commit: f.commit, paths: ['wrapper.sh', 'missing', 'AGENTS.md', 'ci'], manifest,
    catalog: catalog.toString('base64'), revision, pin, expected,
    payload: payload.map(({ path, bytes }) => ({ path, bytes: bytes.toString('base64') })),
    prior: { commit: f.commit, checks: ['base', 'rust'], policy }, targetPolicy: policy,
  };
}
function expected(f, r) {
  return JSON.stringify(reviewEnforcement(r.evidence, f.root, r.commit, r.paths,
    r.manifest, Buffer.from(r.catalog, 'base64'), r.revision, r.pin, r.expected,
    r.payload.map(({ path, bytes }) => ({ path, bytes: Buffer.from(bytes, 'base64') })),
    r.prior, r.targetPolicy)) + '\n';
}
function run(f, input, argv = ['migrate', '--dry-run'], entry = script) {
  const result = spawnSync(process.execPath, [entry, ...argv], {
    cwd: f.root, input, encoding: 'utf8', timeout: 15000, maxBuffer: 4 * limit,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function cli(f, r) {
  const result = run(f, JSON.stringify(r));
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, expected(f, r));
  return result.stdout;
}
function refused(fn, message = 'Unable to preserve mapped policy') {
  let caught;
  assert.throws(fn, (error) => {
    caught = error;
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, message);
    assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
    assert.doesNotMatch(error.stack, /PRIVATE/);
    return true;
  });
  return caught;
}

const encode = (r, lf = '') => Buffer.from(JSON.stringify(r) + lf);

function guarded(t, f, stdout, input, accept) {
  const before = disk(f.root);
  const supplied = Buffer.from(input);
  for (const method of ['mkdtempSync', 'mkdirSync', 'writeFileSync', 'rmSync']) {
    t.mock.method(fs, method, () => assert.fail('unexpected write'));
  }
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
    t.mock.method(console, method, () => assert.fail('unexpected logging'));
  }
  try {
    if (accept) {
      const direct = revalidateMigrationRequest(stdout, input, f.root);
      const actual = requireMappedPolicy(stdout, input, f.root);
      assert.equal(actual instanceof Promise, false);
      assert.deepEqual(actual, direct);
      const preview = actual.review.migration.policy.result.preview;
      assert.equal(preview.baseline.status, 'review');
      for (const flag of ['live-rules-unverified', 'custom-config-unverified', 'release-unverified']) {
        assert.ok(preview.baseline.reasons.includes(flag));
      }
      assert.deepEqual(actual.review.enforcement, direct.review.enforcement);
      assert.equal(actual.review.enforcement.bypass, null);
    } else {
      const first = refused(() => requireMappedPolicy(stdout, input, f.root));
      const second = refused(() => requireMappedPolicy(stdout, input, f.root));
      assert.notEqual(first, second);
    }
    assert.deepEqual(input, supplied);
  } finally { t.mock.restoreAll(); }
  assert.deepEqual(disk(f.root), before);
}

test('returns direct revalidation unchanged for matched, preserved or strengthened policy', (t) => {
  const f = fixture(t);
  for (const change of [() => {},
    (r) => { r.targetPolicy.rust.hosts.reverse(); },
    (r) => { r.prior.policy.rust.hosts = ['macos']; },
    (r) => { r.prior.policy.rust.severity = 'advisory'; },
    (r) => { r.evidence.rules = null; r.evidence.protection = null; }]) {
    const r = request(f);
    // Keep prior and target independently supplied.
    r.targetPolicy = structuredClone(r.targetPolicy);
    change(r);
    const stdout = cli(f, r);
    assert.equal(typeof stdout, 'string');
    assert.ok(stdout.endsWith('\n'));
    for (const lf of ['', '\n']) guarded(t, f, stdout, encode(r, lf), true);
  }
});

for (const [name, change, manifest, reduced, status] of [
  ['lost host', (r) => { r.targetPolicy.rust.hosts = ['macos']; }, legacy, true, 'matched'],
  ['required becoming advisory', (r) => { r.targetPolicy.rust.severity = 'advisory'; }, legacy, true, 'matched'],
  ['removed check', (r) => {
    r.prior.checks.push('sentinel');
    r.prior.policy.sentinel = { severity: 'required', hosts: ['windows'] };
  }, legacy, true, 'matched'],
  ['changed mapped option', (r) => { r.manifest.components.rust.unsafe = false; }, legacy, false, 'review'],
  ['missing legacy manifest with vendor content', () => {}, null, false, 'review'],
  ['extra component', () => {}, JSON.stringify({ profiles: { base: '1.2.3' } }), false, 'review'],
]) {
  test(`refuses fresh successfully revalidated CLI review: ${name}`, (t) => {
    const f = fixture(t, manifest);
    const r = request(f);
    r.targetPolicy = structuredClone(r.targetPolicy);
    change(r);
    const input = encode(r);
    const stdout = cli(f, r);
    const direct = revalidateMigrationRequest(stdout, input, f.root);
    const result = direct.review.migration.policy.result;
    assert.equal(result.reduced, reduced);
    assert.equal(result.preview.mapping.status, status);
    guarded(t, f, stdout, input, false);
  });
}

test('redacts stale stdout, bad wire, invalid stdout and dirty checkout failures', (t) => {
  const f = fixture(t);
  const r = request(f);
  const input = encode(r);
  const stdout = cli(f, r);
  const stale = structuredClone(r);
  stale.evidence.rules = 'PRIVATE stale rules';
  for (const [text, wire] of [[stdout, encode(stale)], [stdout, Buffer.from('PRIVATE bad wire')],
    [stdout.slice(0, -1), input], [new String(stdout), input],
    [stdout + 'PRIVATE', input]]) {
    guarded(t, f, text, wire, false);
  }
  fs.writeFileSync(path.join(f.root, 'wrapper.sh'), 'PRIVATE dirty checkout');
  guarded(t, f, stdout, input, false);
});
