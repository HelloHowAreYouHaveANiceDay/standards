import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { reviewEnforcement } from '../src/review-enforcement.mjs';
import { revalidateDryRun } from '../src/revalidate-dry-run.mjs';
import { decodeMigrationRequest, revalidateMigrationRequest } from '../src/migration-request.mjs';
import { requireCleanBaseline } from '../src/legacy-baseline.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const legacy = JSON.stringify({ profiles: {
  base: '1.2.3', 'rust-base': '1.2.3', 'rust-unsafe': '1.2.3',
} });
function fixture(t, manifest = legacy, vendor = true, suite = true) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.migration-request-test-'));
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

function inputs(f, r) {
  return [r.evidence, f.root, r.commit, r.paths, ...f.args, r.prior, r.targetPolicy];
}
function cli(f, r) {
  const result = run(f, JSON.stringify(r));
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, expected(f, r));
  return result.stdout;
}
function refused(fn, message = 'Unable to revalidate dry run') {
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

// Nested values deliberately need not be semantically valid for structural decoding.
function wire() {
  return {
    evidence: { rules: 'PRIVATE 🔒' }, commit: null, paths: 3, manifest: false,
    catalog: Buffer.from([0, 255, 128]).toString('base64'), revision: [], pin: {},
    expected: null, payload: [{ bytes: 'YQ==', path: { opaque: true } }],
    prior: null, targetPolicy: 'opaque',
  };
}
const encode = (value) => Buffer.from(JSON.stringify(value));

test('decodes synchronously, preserving parsed key order and all other fields', () => {
  const r = Object.fromEntries(Object.entries(wire()).reverse());
  for (const lf of ['', '\n']) {
    const input = Buffer.from(JSON.stringify(r) + lf);
    const before = Buffer.from(input);
    const decoded = decodeMigrationRequest(input);
    assert.equal(decoded instanceof Promise, false);
    assert.deepEqual(Object.keys(decoded), Object.keys(r));
    assert.deepEqual(Object.keys(decoded.payload[0]), ['bytes', 'path']);
    assert.deepEqual(decoded, { ...r, catalog: Buffer.from([0, 255, 128]),
      payload: [{ bytes: Buffer.from('a'), path: { opaque: true } }] });
    assert.deepEqual(input, before);
  }
  const empty = wire();
  empty.catalog = '';
  empty.payload = [{ path: null, bytes: '' }];
  assert.deepEqual(decodeMigrationRequest(encode(empty)).catalog, Buffer.alloc(0));
  assert.deepEqual(decodeMigrationRequest(encode(empty)).payload[0].bytes, Buffer.alloc(0));
});

test('rejects malformed wire bytes, shapes and base64 with fresh generic errors', (t) => {
  const r = wire();
  const text = JSON.stringify(r);
  const invalid = [undefined, null, text, new Uint8Array(encode(r)), {}, 1,
    Buffer.alloc(0), ...['{', 'null', '[]', '1', '"PRIVATE"', ` ${text}`, `${text} `,
      `${text}\n\n`, `${text}\r\n`, JSON.stringify(r, null, 2), `\ufeff${text}`,
      text.replace('{', '{"commit":"PRIVATE",'),
      text.replace('PRIVATE', '\\u0050RIVATE'),
      text.replace('"paths":3', '"paths":3.0'),
      text.replace('"paths":3', '"paths":-0'),
      text.replace('"rules":', '"rules":null,"rules":'),
      text.replace('"bytes":', '"bytes":"Yg==","bytes":')].map((s) => Buffer.from(s)),
    Buffer.concat([encode(r), Buffer.from([0xff])]),
    Buffer.from([0xc0, 0xaf]), Buffer.from([0xed, 0xa0, 0x80])];
  // Invalid UTF-8 inside a JSON string would otherwise survive canonicalization
  // if decoding silently replaced it with U+FFFD.
  const marker = text.indexOf('PRIVATE');
  for (const bytes of [[0xff], [0xc0, 0xaf], [0xed, 0xa0, 0x80], [0xe2, 0x82]]) {
    invalid.push(Buffer.concat([Buffer.from(text.slice(0, marker)), Buffer.from(bytes),
      Buffer.from(text.slice(marker + 'PRIVATE'.length))]));
  }
  const mutate = (fn) => { const value = structuredClone(r); fn(value); invalid.push(encode(value)); };
  for (const key of Object.keys(r)) mutate((v) => { delete v[key]; });
  mutate((v) => { v.extra = 'PRIVATE'; });
  for (const value of [null, {}, ['PRIVATE'], [{ path: 'PRIVATE', bytes: '', extra: 1 }],
    [{ path: 'PRIVATE' }], [null], [{ bytes: '' }]]) mutate((v) => { v.payload = value; });
  for (const value of [null, 1, 'a', 'YQ', 'YR==', 'YQ===', 'YQ==\n', '-_==', '!!!!']) {
    mutate((v) => { v.catalog = value; });
    mutate((v) => { v.payload[0].bytes = value; });
  }
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
    t.mock.method(console, method, () => assert.fail('unexpected logging'));
  }
  const seen = new Set();
  for (const input of invalid) {
    const before = Buffer.isBuffer(input) ? Buffer.from(input) : input;
    for (let i = 0; i < 2; i++) {
      const error = refused(() => decodeMigrationRequest(input), 'Invalid migration request');
      assert.equal(seen.has(error), false);
      seen.add(error);
    }
    assert.deepEqual(input, before);
  }
});

test('counts the optional LF within the inclusive byte limit', () => {
  for (const lf of ['', '\n']) {
    const r = wire();
    r.evidence.rules = '🔒';
    r.evidence.rules += 'x'.repeat(limit - Buffer.byteLength(JSON.stringify(r) + lf));
    const input = Buffer.from(JSON.stringify(r) + lf);
    assert.equal(input.length, limit);
    assert.equal(decodeMigrationRequest(input).evidence.rules, r.evidence.rules);
    refused(() => decodeMigrationRequest(Buffer.concat([input, Buffer.from('\n')])),
      'Invalid migration request');
  }
});

test('import neither reads stdin nor runs the CLI', () => {
  const module = new URL('../src/migration-request.mjs', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    process.stdin[Symbol.asyncIterator] = () => assert.fail('unexpected stdin read');
    process.stdin.on = () => assert.fail('unexpected stdin listener');
    const api = await import(${JSON.stringify(module)});
    assert.deepEqual(Object.keys(api), ['decodeMigrationRequest', 'revalidateMigrationRequest']);
  `], { encoding: 'utf8', timeout: 5000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
});

test('revalidates real CLI stdout using identical wire input without writes', (t) => {
  for (const manifest of [legacy, null]) {
    const f = fixture(t, manifest);
    const r = request(f);
    const stdout = cli(f, r);
    const direct = revalidateDryRun(stdout, ...inputs(f, r));
    const before = disk(f.root);
    for (const method of ['mkdtempSync', 'mkdirSync', 'writeFileSync', 'rmSync']) {
      t.mock.method(fs, method, () => assert.fail('unexpected write'));
    }
    for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
      t.mock.method(console, method, () => assert.fail('unexpected logging'));
    }
    try {
      for (const lf of ['', '\n']) {
        const input = Buffer.from(JSON.stringify(r) + lf);
        const supplied = Buffer.from(input);
        const actual = revalidateMigrationRequest(stdout, input, f.root);
        assert.equal(actual instanceof Promise, false);
        assert.deepEqual(actual, direct);
        assert.deepEqual(input, supplied);
      }
      const stale = structuredClone(r);
      stale.evidence.rules = 'PRIVATE stale evidence';
      const pin = structuredClone(r);
      pin.pin.sha256 = '0'.repeat(64);
      const seen = new Set();
      for (const input of [encode(stale), encode(pin), Buffer.from('PRIVATE malformed'),
        JSON.stringify(r), Buffer.from('\ufeff' + JSON.stringify(r))]) {
        for (let i = 0; i < 2; i++) {
          const error = refused(() => revalidateMigrationRequest(stdout, input, f.root));
          assert.equal(seen.has(error), false);
          seen.add(error);
        }
      }
      refused(() => revalidateMigrationRequest(stdout.slice(0, -1), encode(r), f.root));
    } finally { t.mock.restoreAll(); }
    assert.deepEqual(disk(f.root), before);
  }
});
