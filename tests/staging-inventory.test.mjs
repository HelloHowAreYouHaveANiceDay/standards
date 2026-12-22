import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stagingInventory } from '../src/staging-inventory.mjs';
import { planPinned } from '../src/stage-pinned.mjs';
import { planManifest } from '../src/plan-manifest.mjs';
import { planSuite } from '../src/plan-suite.mjs';
import { planBlobs } from '../src/plan-blobs.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const record = (path, bytes = 'old', mode = '100644') => ({ path, mode, bytes: Buffer.from(bytes) });
const byPath = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

function fixture(t, paths = ['.standards/base/data', '.standards/base/other']) {
  const root = mkdtempSync(join(process.cwd(), '.staging-inventory-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  const git = (args, input) => {
    const result = spawnSync('git', args, { cwd: root, env, input, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trimEnd();
  };
  git(['init', '--quiet', '--object-format=sha1']);
  const blob = (bytes) => git(['hash-object', '-w', '--stdin', '--no-filters'], bytes);
  const tree = (entries) => git(['mktree'], entries);
  const suite = record('ci/suites.json', JSON.stringify({ schema: 'ci-local/1', os_required: 'any',
    suites: [{ id: 'custom', required: true, run: ['echo custom'] }] }), '100755');
  const signer = 'person namespaces="ci-result@hhay" valid-before="20300101" ssh-ed25519 deliberately-not-a-key\n';
  const ci = tree(`100755 blob ${blob(suite.bytes)}\tsuites.json\n`);
  const signers = tree(`100644 blob ${blob(signer)}\tallowed_signers.org\n`);
  const standards = tree(`040000 tree ${signers}\tci-local\n`);
  const commit = git(['commit-tree', tree(
    `040000 tree ${standards}\t.standards\n040000 tree ${ci}\tci\n`)], 'fixture\n');
  const catalog = { base: { versions: { '2.0.0': { paths, requires: {}, options: {}, conflicts: [] } },
    default: '2.0.0' } };
  const bytes = Buffer.from(JSON.stringify(catalog));
  const revision = 'a'.repeat(40);
  const pin = { revision, sha256: digest(bytes) };
  const manifest = { schema: 2, components: { base: { version: '2.0.0' } } };
  const payload = paths.map((path) => ({ path, bytes: Buffer.from([0, 255, 128, 10]) }));
  const expected = { ...pin, checks: ['base'], files: payload.map(({ path, bytes }) => ({
    path, type: 'file', sha256: digest(bytes),
  })) };
  const before = { managed: [record('.standards/old-only')], manifest: null, suite,
    ignored: { secret: true } };
  const args = [manifest, bytes, revision, pin, expected, payload];
  return { root, commit, before, args, catalog, run: () => stagingInventory(root, commit, before, ...args) };
}

function disk(root) {
  const files = {};
  const visit = (directory, prefix = '') => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) visit(join(directory, entry.name), name + '/');
      else files[name] = readFileSync(join(directory, entry.name)).toString('base64');
    }
  };
  visit(root);
  return files;
}

function rejected(f) {
  const input = structuredClone([f.before, f.args]);
  const originalDisk = disk(f.root);
  let previous;
  for (let i = 0; i < 2; i++) {
    assert.throws(f.run, (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to prepare staging inventory');
      assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
      assert.notEqual(error, previous);
      previous = error;
      return true;
    });
    assert.deepEqual(structuredClone([f.before, f.args]), input);
    assert.deepEqual(disk(f.root), originalDisk);
  }
}

test('assembles exact helper records and deltas with pinned lock, absent manifest and suite insertion', (t) => {
  const f = fixture(t);
  const input = structuredClone([f.before, f.args]);
  const originalDisk = disk(f.root);
  const next = f.run();
  const manifest = planManifest(null, f.args[0], f.catalog);
  const suite = planSuite(f.root, f.commit, f.before.suite);
  assert.equal(suite.preview.action, 'insert');
  assert.deepEqual(next.map(({ path }) => path), [
    '.standards.json', '.standards/base/data', '.standards/base/other', '.standards/lock.json', 'ci/suites.json',
  ]);
  assert.deepEqual(next.find(({ path }) => path === '.standards.json'), manifest.after);
  assert.deepEqual(next.at(-1), suite.after);
  const lock = JSON.parse(next.find(({ path }) => path === '.standards/lock.json').bytes);
  assert.equal(lock.revision, f.args[3].revision);
  assert.equal(lock.sha256, f.args[3].sha256);
  assert.ok(!next.some(({ path }) => path === '.standards/old-only'));
  assert.ok(!next.some(({ path }) => path === '.standards/ci-local/allowed_signers.org'));
  assert.deepEqual(planBlobs([...f.before.managed, f.before.suite], next),
    [...planPinned(f.before.managed, ...f.args), ...manifest.plan, ...suite.plan].sort(byPath));
  assert.deepEqual(structuredClone([f.before, f.args]), input);
  assert.deepEqual(disk(f.root), originalDisk);

  f.before.managed = next.filter(({ path }) => path.startsWith('.standards/'))
    .map((entry) => ({ ...entry, mode: '100755', bytes: Buffer.from('previous') })).reverse();
  f.before.manifest = { ...manifest.after, mode: '100755' };
  assert.deepEqual(planBlobs([...f.before.managed, f.before.manifest, f.before.suite], f.run()),
    [...planPinned(f.before.managed, ...f.args),
      ...planManifest(f.before.manifest, f.args[0], f.catalog).plan, ...suite.plan].sort(byPath));
  const ordered = f.run();
  f.before.managed.reverse();
  assert.deepEqual(f.run(), ordered);
});

test('output buffers are independent of all inputs, one another and later calls', (t) => {
  const f = fixture(t);
  const first = f.run();
  const saved = f.run();
  const savedSnapshot = structuredClone(saved);
  const input = structuredClone([f.before, f.args]);
  for (let i = 0; i < first.length; i++) {
    const copy = f.run();
    copy[i].bytes.fill(42);
    for (let j = 0; j < copy.length; j++) if (j !== i) assert.deepEqual(copy[j], saved[j]);
  }
  first.forEach(({ bytes }) => bytes.fill(0));
  assert.deepEqual(structuredClone([f.before, f.args]), input);
  assert.deepEqual(f.run(), saved);
  f.before.suite.bytes.fill(0);
  f.args[1].fill(0);
  f.args[5].forEach(({ bytes }) => bytes.fill(0));
  assert.deepEqual(structuredClone(saved), savedSnapshot);
});

test('redacts bad pin, mismatched suite and malformed full inventories', (t) => {
  for (const change of [
    (f) => { f.args[3].sha256 = 'b'.repeat(64); },
    (f) => { f.before.suite.bytes = Buffer.from('SECRET suite'); },
    (f) => { f.before.manifest = record('SECRET'); },
    (f) => { f.before.managed.push({ ...f.before.managed[0] }); },
  ]) {
    const f = fixture(t);
    change(f);
    rejected(f);
  }
});

test('rejects cross-snapshot directory and leaf casing and both file-directory swap directions', (t) => {
  for (const old of ['.standards/Base/old', '.standards/base/DATA',
    '.standards/base', '.standards/base/data/child']) {
    const f = fixture(t);
    f.before.managed = [record(old)];
    rejected(f);
  }
});

test('checks every old and new segment for trailing dots and reserved stems', (t) => {
  const segments = ['bad.', 'CON', 'prn.txt', 'Aux.json', 'nul.ext',
    ...Array.from({ length: 9 }, (_, i) => `cOm${i + 1}.txt`),
    ...Array.from({ length: 9 }, (_, i) => `LpT${i + 1}.data`)];
  for (const segment of segments) {
    for (const suffix of ['', '/child']) {
      const unsafe = `.standards/${segment}${suffix}`;
      const old = fixture(t);
      old.before.managed = [record(unsafe)];
      rejected(old);
      rejected(fixture(t, [unsafe]));
    }
  }
});
