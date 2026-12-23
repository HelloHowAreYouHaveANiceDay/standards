import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { reviewEnforcement } from '../src/review-enforcement.mjs';
import { stageRequest } from '../src/stage-request.mjs';
import { revalidateMigrationRequest } from '../src/migration-request.mjs';
import { requireCleanBaseline } from '../src/legacy-baseline.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const lock = (name, bytes = 'inert') => `${digest(bytes)}  ${name}\n`;
const signerPath = '.standards/ci-local/allowed_signers.org';
const signerBytes = 'person namespaces="ci-result@hhay" valid-before="20300101" ssh-ed25519 fixture\n';
const legacy = JSON.stringify({ profiles: {
  base: '1.2.3', 'rust-base': '1.2.3', 'rust-unsafe': '1.2.3',
} });
function fixture(t, change = () => {}) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.stage-request-test-'));
  const temp = path.join(root, '..', path.basename(root) + '-temp');
  fs.mkdirSync(temp);
  const saved = Object.fromEntries(['TMPDIR', 'TEMP', 'TMP'].map((key) => [key, process.env[key]]));
  for (const key of Object.keys(saved)) process.env[key] = temp;
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  const git = (args, input) => fixtureGit(args, { cwd: root, env, input, encoding: 'utf8' });
  git(['init', '--quiet', '--object-format=sha1']);
  const tree = (records) => git(['mktree'], records.map(([name, bytes, type = 'blob']) =>
    `${type === 'tree' ? '040000' : '100644'} ${type} ${type === 'tree' ? bytes : fixtureBlob(root, git, bytes)}\t${name}\n`).join(''));
  const vendor = new Map([
    ['base.SHA256SUMS', [lock('.standards/base-data') + lock(signerPath, signerBytes)]],
    ['ci-local', [tree([['allowed_signers.org', signerBytes]]), 'tree']],
    ['rust-base.SHA256SUMS', [lock('.standards/rust-data')]],
    ['rust-unsafe.SHA256SUMS', [lock('.standards/unsafe-data')]],
    ['base-data', ['inert']], ['rust-data', ['inert']], ['unsafe-data', ['inert']],
  ]);
  change(vendor);
  const records = [
    ['.standards.json', legacy],
    ['.standards', tree([...vendor].map(([name, [bytes, mode]]) =>
      [name, bytes, mode])), 'tree'],
    ['ci', tree([['suites.json', JSON.stringify({
      schema: 'ci-local/1', os_required: 'any', suites: [
        { id: 'test', required: false, run: ['inert PRIVATE command'] },
      ],
    })]]), 'tree'],
    ['AGENTS.md', 'PRIVATE guidance'], ['wrapper.sh', 'PRIVATE wrapper'],
  ];
  const commit = git(['commit-tree', tree(records)], 'preview fixture\n');
  git(['update-ref', 'HEAD', commit]);
  git(['reset', '--hard', commit]);
  assert.equal(requireCleanBaseline(root, commit), true);
  const catalog = Object.fromEntries(['base', 'rust'].map((name) => [name, {
    default: '2.0.0', versions: { '2.0.0': {
      paths: name === 'base' ? ['.standards/base-data', signerPath] : ['.standards/rust-data', '.standards/unsafe-data'], requires: {}, conflicts: [],
      options: name === 'rust' ? { unsafe: [false, true] } : {},
    } },
  }]));
  const bytes = Buffer.from(JSON.stringify(catalog));
  const revision = 'a'.repeat(40);
  const pin = { revision, sha256: digest(bytes) };
  const payload = ['base', 'rust', 'unsafe'].map((name) => ({ path: `.standards/${name}-data`, bytes: Buffer.from('inert') }));
  payload.push({ path: signerPath, bytes: Buffer.from(signerBytes) });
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
    commit: f.commit, paths: ['wrapper.sh', 'AGENTS.md'], manifest,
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
function refused(fn, message = 'Unable to stage migration request') {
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

function silent(t, fn) {
  let logs = 0;
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
    t.mock.method(console, method, () => { logs++; });
  }
  try { return fn(); } finally {
    t.mock.restoreAll();
    assert.equal(logs, 0, 'unexpected logging');
  }
}

function rejected(t, f, stdout, input, inspector) {
  const before = disk(f.root);
  const supplied = Buffer.isBuffer(input) ? Buffer.from(input) : input;
  let calls = 0;
  silent(t, () => {
    const errors = Array.from({ length: 2 }, () => refused(() =>
      stageRequest(stdout, input, f.root, inspector === undefined ? () => { calls++; } : inspector)));
    assert.notEqual(errors[0], errors[1]);
  });
  assert.equal(calls, 0);
  assert.deepEqual(input, supplied);
  assert.deepEqual(disk(f.root), before);
}

for (const lf of ['', '\n']) {
  test(`stages the complete owned CLI review with request LF=${Boolean(lf)}`, (t) => {
    const f = fixture(t);
    const r = request(f);
    const input = encode(r, lf);
    const supplied = Buffer.from(input);
    const stdout = cli(f, r);
    assert.ok(stdout.endsWith('\n'));
    const before = disk(f.root);
    const sentinel = Object.freeze({ inspected: true });
    let clone;
    let calls = 0;
    const actual = silent(t, () => stageRequest(stdout, input, f.root, (directory, base, candidate) => {
      calls++;
      clone = directory;
      assert.notEqual(clone, f.root);
      assert.equal(base, f.commit);
      const read = (args) => fixtureGit(args, { cwd: clone, encoding: 'utf8' });
      const paths = read(['ls-tree', '-r', '--name-only', candidate]).split('\n');
      assert.ok(paths.includes('.standards/lock.json'));
      for (const name of ['base', 'rust-base', 'rust-unsafe']) {
        assert.ok(!paths.includes(`.standards/${name}.SHA256SUMS`));
        assert.ok(read(['show', `${base}:.standards/${name}.SHA256SUMS`]));
      }
      assert.equal(read(['show', `${candidate}:wrapper.sh`]), 'PRIVATE wrapper');
      assert.equal(read(['show', `${candidate}:AGENTS.md`]), 'PRIVATE guidance');
      assert.equal(requireCleanBaseline(f.root, f.commit), true);
      return sentinel;
    }));
    assert.equal(actual, sentinel);
    assert.equal(calls, 1);
    assert.equal(fs.existsSync(path.dirname(clone)), false);
    assert.equal(f.git(['rev-parse', 'HEAD']), f.commit);
    assert.equal(requireCleanBaseline(f.root, f.commit), true);
    assert.deepEqual(disk(f.root), before);
    assert.deepEqual(input, supplied);
  });
}

test('rejects malformed requests, altered outer reviews, and invalid inspectors without inspection', (t) => {
  const f = fixture(t);
  const r = request(f);
  const input = encode(r);
  const stdout = cli(f, r);
  const altered = JSON.parse(stdout);
  altered.enforcement.rules = 'PRIVATE altered review';
  assert.deepEqual(altered.migration, JSON.parse(stdout).migration);
  for (const wire of [Buffer.from('PRIVATE malformed'), input.toString(), new Uint8Array(input), null]) {
    rejected(t, f, stdout, wire);
  }
  rejected(t, f, JSON.stringify(altered) + '\n', input);
  for (const text of [stdout.slice(0, -1), new String(stdout), stdout + 'PRIVATE']) {
    rejected(t, f, text, input);
  }
  for (const inspect of [null, {}, 42, 'PRIVATE']) rejected(t, f, stdout, input, inspect);
  refused(() => stageRequest(stdout, input, f.root, undefined));
});

test('rejects freshly previewed loss of a required host', (t) => {
  const f = fixture(t);
  const r = request(f);
  r.targetPolicy = structuredClone(r.targetPolicy);
  r.targetPolicy.rust.hosts = ['macos'];
  const stdout = cli(f, r);
  assert.equal(revalidateMigrationRequest(stdout, encode(r), f.root)
    .review.migration.policy.result.reduced, true);
  rejected(t, f, stdout, encode(r));
});

for (const [reason, change] of [
  ['lock-missing', (v) => v.delete('base.SHA256SUMS')],
  ['payload-changed', (v) => v.set('base-data', ['PRIVATE changed'])],
]) {
  test(`rejects a reported ${reason} before inspection`, (t) => {
    const f = fixture(t, change);
    const r = request(f);
    const stdout = cli(f, r);
    const result = revalidateMigrationRequest(stdout, encode(r), f.root).review.migration.policy.result;
    assert.ok(result.preview.baseline.reasons.includes(reason));
    rejected(t, f, stdout, encode(r));
  });
}

test('rejects a dirty checkout and preserves staged, unstaged and untracked dirt', (t) => {
  const f = fixture(t);
  const r = request(f);
  const stdout = cli(f, r);
  fs.writeFileSync(path.join(f.root, 'wrapper.sh'), 'PRIVATE staged dirt');
  f.git(['add', 'wrapper.sh']);
  fs.writeFileSync(path.join(f.root, 'wrapper.sh'), 'PRIVATE unstaged dirt');
  fs.writeFileSync(path.join(f.root, 'untracked'), 'PRIVATE untracked dirt');
  rejected(t, f, stdout, encode(r));
});

for (const mode of ['throw', 'thenable']) {
  test(`cleans up after one inspection with a ${mode} failure`, (t) => {
    const f = fixture(t);
    const r = request(f);
    const stdout = cli(f, r);
    const before = disk(f.root);
    const clones = [];
    let calls = 0;
    silent(t, () => {
      const errors = Array.from({ length: 2 }, () => {
        const previous = calls;
        const error = refused(() => stageRequest(stdout, encode(r), f.root, (clone) => {
          calls++;
          clones.push(clone);
          if (mode === 'throw') throw new Error('PRIVATE inspector');
          return { then() {} };
        }));
        assert.equal(calls, previous + 1);
        assert.equal(fs.existsSync(path.dirname(clones.at(-1))), false);
        return error;
      });
      assert.notEqual(errors[0], errors[1]);
    });
    assert.deepEqual(disk(f.root), before);
    assert.equal(requireCleanBaseline(f.root, f.commit), true);
  });
}

test('rejects a freshly previewed mapping mismatch', (t) => {
  const f = fixture(t);
  const r = request(f);
  r.manifest.components.rust.unsafe = false;
  const stdout = cli(f, r);
  assert.equal(revalidateMigrationRequest(stdout, encode(r), f.root)
    .review.migration.policy.result.preview.mapping.status, 'review');
  rejected(t, f, stdout, encode(r));
});
