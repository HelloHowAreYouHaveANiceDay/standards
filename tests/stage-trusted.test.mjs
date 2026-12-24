import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { reviewEnforcement } from '../src/review-enforcement.mjs';
import { stageRequest } from '../src/stage-request.mjs';
import { stageTrusted } from '../src/stage-trusted.mjs';
import { renderLock } from '../src/verify-lock.mjs';
import { requireCleanBaseline } from '../src/legacy-baseline.mjs';
import { verifyInstalled } from '../src/verify-installed.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const lock = (name, bytes = 'inert') => `${digest(bytes)}  ${name}\n`;
const signerPath = '.standards/ci-local/allowed_signers.org';
const signerBytes = 'person namespaces="ci-result@hhay" valid-before="20300101" ssh-ed25519 fixture\n';
const legacy = JSON.stringify({ profiles: {
  base: '1.2.3', 'rust-base': '1.2.3', 'rust-unsafe': '1.2.3',
} });
function fixture(t, change = () => {}) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.stage-trusted-test-'));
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
function refused(fn, message = 'Unable to stage trusted migration') {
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

// Provision from the fixed fixture, independently of the wire request under test.
function releaseLock(f) {
  return renderLock(f.args[0], f.catalog, f.args[4]);
}

function rejected(t, f, stdout, input, trustedLock, inspector) {
  const before = disk(f.root);
  const supplied = Buffer.isBuffer(input) ? Buffer.from(input) : input;
  const suppliedLock = Buffer.isBuffer(trustedLock) ? Buffer.from(trustedLock) : trustedLock;
  let calls = 0;
  silent(t, () => {
    const errors = Array.from({ length: 2 }, () => refused(() =>
      stageTrusted(stdout, input, f.root, trustedLock,
        inspector === undefined ? () => { calls++; } : inspector)));
    assert.notEqual(errors[0], errors[1]);
  });
  assert.equal(calls, 0);
  assert.deepEqual(input, supplied);
  assert.deepEqual(trustedLock, suppliedLock);
  assert.deepEqual(disk(f.root), before);
}

for (const lf of ['', '\n']) {
  test(`matching independent lock stages the CLI review with request LF=${Boolean(lf)}`, (t) => {
    const f = fixture(t);
    const trustedLock = releaseLock(f);
    const r = request(f);
    const input = encode(r, lf);
    const supplied = Buffer.from(input);
    const suppliedLock = Buffer.from(trustedLock);
    const stdout = cli(f, r);
    const before = disk(f.root);
    const sentinel = Object.freeze({ inspected: true });
    let clone;
    let calls = 0;
    const actual = silent(t, () => stageTrusted(stdout, input, f.root, trustedLock,
      (directory, base, candidate) => {
        calls++;
        clone = directory;
        assert.notEqual(clone, f.root);
        assert.equal(base, f.commit);
        const result = spawnSync('git', ['show', `${candidate}:.standards/lock.json`], { cwd: clone });
        assert.equal(result.status, 0);
        assert.deepEqual(result.stdout, trustedLock);
        assert.equal(requireCleanBaseline(f.root, f.commit), true);
        return sentinel;
      }));
    assert.equal(actual, sentinel);
    assert.equal(calls, 1);
    assert.equal(fs.existsSync(path.dirname(clone)), false);
    assert.equal(requireCleanBaseline(f.root, f.commit), true);
    assert.deepEqual(disk(f.root), before);
    assert.deepEqual(input, supplied);
    assert.deepEqual(trustedLock, suppliedLock);
  });
}

test('verifies the complete trusted candidate offline and rejects manifest whitespace', (t) => {
  const f = fixture(t);
  const r = request(f);
  const input = encode(r);
  const stdout = cli(f, r);
  const before = disk(f.root);
  const installed = fs.mkdtempSync(path.join(os.tmpdir(), 'trusted-installed-'));
  t.after(() => fs.rmSync(installed, { recursive: true, force: true }));
  let clone;
  let calls = 0;
  let inspectorError;
  let actual;
  try {
    actual = stageTrusted(stdout, input, f.root, releaseLock(f), (directory, base, candidate) => {
      calls++;
      clone = directory;
      try {
        assert.equal(base, f.commit);
        const gitBytes = (args) => {
          const result = spawnSync('git', args, { cwd: directory, maxBuffer: 4 * limit });
          assert.ifError(result.error);
          assert.equal(result.signal, null);
          assert.equal(result.status, 0);
          return result.stdout;
        };
        const listing = gitBytes(['ls-tree', '-r', '-z', candidate]).toString('utf8');
        assert.ok(listing.endsWith('\0'));
        for (const record of listing.slice(0, -1).split('\0')) {
          const match = /^(100644|100755) blob ([0-9a-f]{40})\t(.+)$/.exec(record);
          assert.ok(match, 'expected only regular files in the fixed candidate fixture');
          const [, mode, oid, name] = match;
          const destination = path.join(installed, name);
          fs.mkdirSync(path.dirname(destination), { recursive: true });
          fs.writeFileSync(destination, gitBytes(['cat-file', 'blob', oid]), {
            mode: Number.parseInt(mode, 8) & 0o777,
          });
        }
        const verify = () => verifyInstalled(installed, f.args[0], f.catalog, f.args[4]);
        assert.equal(verify(), true);
        const manifest = path.join(installed, '.standards.json');
        const original = fs.readFileSync(manifest);
        fs.appendFileSync(manifest, Buffer.from(' '));
        assert.throws(verify, { message: 'Unable to verify installation' });
        fs.writeFileSync(manifest, original);
        assert.equal(verify(), true);
        return true;
      } catch (error) {
        inspectorError = error;
        throw error;
      }
    });
  } catch (error) {
    // Staging redacts inspector errors; retain the original assertion failure.
    throw inspectorError ?? error;
  }
  assert.equal(actual, true);
  assert.equal(calls, 1);
  assert.deepEqual(disk(f.root), before);
  assert.equal(requireCleanBaseline(f.root, f.commit), true);
  assert.equal(fs.existsSync(path.dirname(clone)), false);
});

for (const variation of ['payload', 'revision']) {
  test(`consistent changed ${variation} passes ordinary staging but fails the original lock`, (t) => {
    const f = fixture(t);
    const trustedLock = releaseLock(f);
    const r = request(f);
    if (variation === 'payload') {
      const changed = Buffer.from('PRIVATE replacement payload');
      r.payload[0].bytes = changed.toString('base64');
      r.expected.files[0].sha256 = digest(changed);
    } else {
      r.revision = 'b'.repeat(40);
      r.pin.revision = r.revision;
      r.expected.revision = r.revision;
    }
    const input = encode(r);
    const stdout = cli(f, r);
    const before = disk(f.root);
    const sentinel = {};
    let calls = 0;
    let clone;
    assert.equal(stageRequest(stdout, input, f.root, (directory) => {
      calls++;
      clone = directory;
      return sentinel;
    }), sentinel);
    assert.equal(calls, 1);
    assert.equal(fs.existsSync(path.dirname(clone)), false);
    assert.deepEqual(disk(f.root), before);
    rejected(t, f, stdout, input, trustedLock);
  });
}

test('rejects missing, nonbuffer and inexact locks before inspection', (t) => {
  const f = fixture(t);
  const trustedLock = releaseLock(f);
  const r = request(f);
  const input = encode(r);
  const stdout = cli(f, r);
  const edited = Buffer.from(trustedLock);
  edited[edited.indexOf(Buffer.from('a'.repeat(40)))] = 'b'.charCodeAt(0);
  for (const invalid of [undefined, null, {}, trustedLock.toString(),
    new Uint8Array(trustedLock), edited, Buffer.concat([trustedLock, Buffer.from('\n')])]) {
    rejected(t, f, stdout, input, invalid);
  }
});

test('rejects malformed input, changed reviews and invalid inspectors with a correct lock', (t) => {
  const f = fixture(t);
  const trustedLock = releaseLock(f);
  const r = request(f);
  const input = encode(r);
  const stdout = cli(f, r);
  for (const invalid of [Buffer.from('PRIVATE malformed'), input.toString(),
    new Uint8Array(input), null, undefined]) {
    rejected(t, f, stdout, invalid, trustedLock);
  }
  const altered = JSON.parse(stdout);
  altered.enforcement.rules = 'PRIVATE altered review';
  for (const text of [JSON.stringify(altered) + '\n', stdout.slice(0, -1), stdout + 'PRIVATE']) {
    rejected(t, f, text, input, trustedLock);
  }
  for (const inspect of [null, {}, 42, 'PRIVATE']) {
    rejected(t, f, stdout, input, trustedLock, inspect);
  }
  const before = disk(f.root);
  silent(t, () => refused(() => stageTrusted(stdout, input, f.root, trustedLock)));
  assert.deepEqual(disk(f.root), before);
});

test('a matching lock still requires the catalog pin and payload validation', (t) => {
  const f = fixture(t);
  const trustedLock = releaseLock(f);
  const stdout = cli(f, request(f));
  for (const variation of ['pin', 'payload']) {
    const r = request(f);
    if (variation === 'pin') r.pin = { ...r.pin, sha256: '0'.repeat(64) };
    else r.payload[0].bytes = Buffer.from('PRIVATE invalid payload').toString('base64');
    rejected(t, f, stdout, encode(r), trustedLock);
  }
});

test('redacts a throwing inspector after one call and removes the clone', (t) => {
  const f = fixture(t);
  const trustedLock = releaseLock(f);
  const input = encode(request(f));
  const supplied = Buffer.from(input);
  const suppliedLock = Buffer.from(trustedLock);
  const stdout = cli(f, request(f));
  const before = disk(f.root);
  let calls = 0;
  let clone;
  silent(t, () => refused(() => stageTrusted(stdout, input, f.root, trustedLock, (directory) => {
    calls++;
    clone = directory;
    throw new Error('PRIVATE inspector');
  })));
  assert.equal(calls, 1);
  assert.equal(fs.existsSync(path.dirname(clone)), false);
  assert.deepEqual(disk(f.root), before);
  assert.deepEqual(input, supplied);
  assert.deepEqual(trustedLock, suppliedLock);
  assert.equal(requireCleanBaseline(f.root, f.commit), true);
});
