import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { reviewEnforcement } from '../src/review-enforcement.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const legacy = JSON.stringify({ profiles: {
  base: '1.2.3', 'rust-base': '1.2.3', 'rust-unsafe': '1.2.3',
} });
function fixture(t, manifest = legacy, vendor = true, suite = true) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.standards-v2-cli-test-'));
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

const script = fileURLToPath(new URL('../scripts/standards-v2.mjs', import.meta.url));
const limit = 16777216;
const failure = { status: 1, stdout: '', stderr: 'Unable to preview migration\n' };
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

test('matches the helper twice for normal, partial and unknown evidence, preserving sources', (t) => {
  for (const manifest of [legacy, null]) {
    const f = fixture(t, manifest);
    // Checkout content is deliberately unrelated to the captured commit.
    fs.writeFileSync(path.join(f.root, 'wrapper.sh'), 'PRIVATE uncommitted source');
    const before = disk(f.root);
    for (const unknown of [false, true]) {
      const r = request(f);
      if (unknown) r.evidence = { commit: f.commit, rules: null, protection: null, bypass: null };
      const output = expected(f, r);
      if (manifest === null) assert.match(output, /manifest-missing/);
      assert.match(output, /live-rules-unverified/);
      assert.doesNotMatch(output, /PRIVATE rules|PRIVATE 🔒|PRIVATE guidance|PRIVATE wrapper|PRIVATE uncommitted/);
      for (let i = 0; i < 2; i++) {
        assert.deepEqual(run(f, JSON.stringify(r) + (i ? '\n' : '')),
          { status: 0, stdout: output, stderr: '' });
      }
      const permuted = Object.fromEntries(Object.entries(r).reverse());
      permuted.payload = r.payload.map((entry) => ({ bytes: entry.bytes, path: entry.path })).reverse();
      assert.deepEqual(run(f, JSON.stringify(permuted)),
        { status: 0, stdout: expected(f, permuted), stderr: '' });
    }
    assert.deepEqual(disk(f.root), before);
  }
});

test('executes through a symlink', (t) => {
  const f = fixture(t);
  const entry = path.join(f.root, 'preview.mjs');
  try { fs.symlinkSync(script, entry); } catch (error) {
    if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) return t.skip('symlinks unavailable');
    throw error;
  }
  const r = request(f);
  assert.deepEqual(run(f, JSON.stringify(r), ['migrate', '--dry-run'], entry),
    { status: 0, stdout: expected(f, r), stderr: '' });
});

test('rejects arguments before waiting for stdin EOF', async () => {
  for (const argv of [[], ['migrate'], ['migrate', '--apply'], ['--dry-run', 'migrate'],
    ['migrate', '--dry-run', '--apply'], ['migrate', '--dry-run', '--dry-run']]) {
    const child = spawn(process.execPath, [script, ...argv], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    try {
      const status = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code) => resolve(code));
      });
      assert.deepEqual({ status, stdout, stderr }, failure);
    } finally { clearTimeout(timer); child.stdin.destroy(); }
  }
});

test('rejects malformed bytes, noncanonical JSON, shapes, base64 and helper failures with redaction', (t) => {
  const f = fixture(t);
  const r = request(f);
  const text = JSON.stringify(r);
  const invalid = ['', '{', 'null', '[]', '1', '"PRIVATE"', ` ${text}`, `${text} `,
    `${text}\n\n`, `${text}\r\n`, JSON.stringify(r, null, 2), `\ufeff${text}`,
    text.replace('{', '{"commit":"PRIVATE",'),
    text.replace('PRIVATE rules', '\\u0050RIVATE rules'),
    Buffer.concat([Buffer.from(text), Buffer.from([0xff])]),
    Buffer.from([0xc0, 0xaf]), Buffer.from([0xed, 0xa0, 0x80]),
    text.replace('"rules":"PRIVATE rules"', '"rules":null,"rules":"PRIVATE rules"')];
  const mutate = (fn) => { const value = structuredClone(r); fn(value); invalid.push(JSON.stringify(value)); };
  for (const key of Object.keys(r)) mutate((v) => { delete v[key]; });
  mutate((v) => { v.extra = 'PRIVATE'; });
  for (const value of [null, {}, ['PRIVATE'], [{ path: 'PRIVATE', bytes: '', extra: 1 }],
    [{ path: 'PRIVATE' }], [null], [{ bytes: '' }]]) mutate((v) => { v.payload = value; });
  for (const value of [null, 1, 'a', 'YQ', 'YR==', 'YQ===', 'YQ==\n', '-_==', '!!!!']) {
    mutate((v) => { v.catalog = value; });
    mutate((v) => { v.payload[0].bytes = value; });
  }
  mutate((v) => { v.pin.sha256 = '0'.repeat(64); });
  mutate((v) => { v.paths = ['../PRIVATE']; });
  mutate((v) => { v.evidence.rules = ''; });
  mutate((v) => { v.payload[0].path = '/PRIVATE'; });
  const before = disk(f.root);
  for (const input of invalid) assert.deepEqual(run(f, input), failure);
  assert.deepEqual(disk(f.root), before);
});

test('accepts the inclusive raw byte boundary and rejects overflow', (t) => {
  const f = fixture(t);
  const r = request(f);
  // Unused catalog metadata remains canonical and is bound by the independent pin.
  // Base64 grows in units of four, so use opaque evidence to align each raw boundary.
  for (const lf of ['', '\n']) {
    r.catalog = '';
    r.evidence.rules = 'PRIVATE rules';
    const available = limit - lf.length - Buffer.byteLength(JSON.stringify(r));
    r.evidence.rules += 'x'.repeat(available % 4);
    const encodedLength = available - available % 4;
    const data = JSON.parse(f.args[1]);
    data.base.padding = '';
    data.base.padding = 'x'.repeat(encodedLength / 4 * 3 - Buffer.byteLength(JSON.stringify(data)));
    const catalog = Buffer.from(JSON.stringify(data));
    r.catalog = catalog.toString('base64');
    r.pin.sha256 = digest(catalog);
    r.expected.sha256 = r.pin.sha256;
    const exact = JSON.stringify(r) + lf;
    assert.equal(Buffer.byteLength(exact), limit);
    assert.deepEqual(run(f, exact), { status: 0, stdout: expected(f, r), stderr: '' });
    assert.deepEqual(run(f, exact + '\n'), failure);
  }
});

test('stops consuming on overflow without waiting for EOF', async () => {
  const child = spawn(process.execPath, [script, 'migrate', '--dry-run']);
  child.stdin.on('error', () => {}); // Closing the pipe on rejection can produce EPIPE.
  let stdout = '', stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
  try {
    const closed = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (status) => resolve(status));
    });
    child.stdin.write(Buffer.alloc(limit + 1, 0x20));
    const status = await closed;
    assert.deepEqual({ status, stdout, stderr }, failure);
  } finally { clearTimeout(timer); child.stdin.destroy(); }
});

test('redacts stdin read errors', (t) => {
  if (process.platform === 'win32') return t.skip('directory stdin is POSIX-specific');
  const f = fixture(t);
  const fd = fs.openSync(f.root, 'r');
  try {
    const result = spawnSync(process.execPath, [script, 'migrate', '--dry-run'], {
      cwd: f.root, stdio: [fd, 'pipe', 'pipe'], encoding: 'utf8', timeout: 5000,
    });
    assert.ifError(result.error);
    assert.deepEqual({ status: result.status, stdout: result.stdout, stderr: result.stderr }, failure);
  } finally { fs.closeSync(fd); }
});
