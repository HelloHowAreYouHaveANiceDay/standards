import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { planMigration } from '../src/plan-migration.mjs';
import { stagePinned, planPinned } from '../src/stage-pinned.mjs';
import { planManifest } from '../src/plan-manifest.mjs';
import { planSuite } from '../src/plan-suite.mjs';
import { planBlobs } from '../src/plan-blobs.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const file = (path, bytes, mode = '100644') => ({ path, mode, bytes: Buffer.from(bytes) });

function fixture(t) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.plan-migration-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  const git = (args, input) => fixtureGit(args, { cwd: root, env, input, encoding: 'utf8' });
  git(['init', '--quiet', '--object-format=sha1']);
  // Construct disposable commits without touching the workspace index or configuration.
  function commit(records) {
    function tree(entries, prefix = '') {
      const groups = new Map();
      for (const entry of entries) {
        const name = entry.path.slice(prefix.length).split('/')[0];
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(entry);
      }
      return git(['mktree'], [...groups].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        .map(([name, group]) => {
          const entry = group[0];
          return entry.path === prefix + name
            ? `${entry.mode} blob ${fixtureBlob(root, git, entry.bytes)}\t${name}\n`
            : `040000 tree ${tree(group, prefix + name + '/')}\t${name}\n`;
        }).join(''));
    }
    return git(['commit-tree', tree(records)], 'migration fixture\n');
  }
  const catalog = { base: { default: '2.0.0', versions: { '2.0.0': {
    paths: ['.standards/base/data'], requires: {}, options: {}, conflicts: [],
  } } } };
  const bytes = Buffer.from(JSON.stringify(catalog));
  const revision = 'a'.repeat(40);
  const pin = { revision, sha256: digest(bytes) };
  const manifest = { schema: 2, components: { base: { version: '2.0.0' } } };
  const payload = [{ path: '.standards/base/data', bytes: Buffer.from([0, 255, 128, 10]) }];
  const expected = { ...pin, checks: ['base'], files: payload.map(({ path, bytes }) => ({
    path, type: 'file', sha256: digest(bytes),
  })) };
  const args = [manifest, bytes, revision, pin, expected, payload];
  const before = { managed: [file('.standards/base/data', 'old', '100755'),
    file('.standards/old-only', 'remove'), file('.standards/lock.json', 'old lock')],
  manifest: null, suite: file('ci/suites.json', JSON.stringify({
    schema: 'ci-local/1', os_required: 'any', suites: [
      { id: 'install', required: true, run: ['npm ci'] },
    ],
  }), '100755'), ignored: 'extra before keys are ignored' };
  const signer = file('ci/signers.json', '{"existing":"signer"}\n');
  const inventory = [...before.managed, before.suite, signer];
  return { root, commit, catalog, args, before, signer, inventory, head: commit(inventory) };
}

function inventory(root, prefix = '') {
  return fs.readdirSync(path.join(root, prefix), { withFileTypes: true }).flatMap((entry) => {
    const name = prefix + entry.name;
    return entry.isDirectory() ? inventory(root, name + '/') : [file(name,
      fs.readFileSync(path.join(root, name)),
      fs.statSync(path.join(root, name)).mode & 0o111 ? '100755' : '100644')];
  });
}

function noBuffers(value) {
  assert.equal(Buffer.isBuffer(value), false);
  if (value && typeof value === 'object') Object.values(value).forEach(noBuffers);
}

test('matches complete staged inventories, preserves signer, repeats empty and ignores inventory order', (t) => {
  const f = fixture(t);
  const snapshot = structuredClone([f.before, f.args]);
  const staged = stagePinned(f.root, ...f.args);
  const managed = inventory(staged);
  const selection = planManifest(f.before.manifest, f.args[0], f.catalog);
  const suite = planSuite(f.root, f.head, f.before.suite);
  const after = [...managed, selection.after, suite.after, f.signer];
  const disk = inventory(f.root);
  const result = planMigration(f.root, f.head, f.before, ...f.args);
  assert.deepEqual(inventory(f.root), disk);
  assert.deepEqual(Object.keys(result), ['commit', 'resolved', 'preview', 'plan']);
  assert.equal(result.commit, f.head);
  assert.deepEqual(result.resolved, selection.resolved);
  assert.deepEqual(result.preview, suite.preview);
  assert.equal(result.preview.action, 'insert');
  assert.deepEqual(result.plan, planBlobs(f.inventory, after));
  assert.deepEqual(result.plan.map(({ path }) => path), result.plan.map(({ path }) => path).sort());
  assert.ok(result.plan.some((delta) => delta.path === '.standards/old-only' && delta.after === null));
  assert.ok(result.plan.some((delta) => delta.path === '.standards.json' && delta.before === null));
  assert.deepEqual(result.plan.filter(({ path }) => path.startsWith('.standards/')),
    planPinned(f.before.managed, ...f.args));
  noBuffers(result);
  assert.deepEqual(planMigration(f.root, f.head,
    { ...f.before, managed: [...f.before.managed].reverse() }, ...f.args), result);
  const next = f.commit(after);
  const nextBefore = { managed, manifest: selection.after, suite: suite.after };
  assert.deepEqual(planMigration(f.root, next, nextBefore, ...f.args).plan, []);
  assert.deepEqual(planMigration(f.root, next,
    { ...nextBefore, managed: [...managed].reverse() }, ...f.args).plan, []);
  assert.deepEqual(structuredClone([f.before, f.args]), snapshot);
  result.preview.manifest.suites.length = 0;
  result.resolved.components.base.version = 'changed';
  result.plan[0].after = null;
  assert.deepEqual(structuredClone([f.before, f.args]), snapshot);
});

test('redacts each helper failure with fresh plain errors and preserves inputs', (t) => {
  const f = fixture(t);
  for (const change of [
    (before, args) => { args[3].sha256 = 'b'.repeat(64); },
    (before, args) => { args[0].components.base.version = 'SECRET'; },
    (before) => { before.manifest = file('.standards.json', 'SECRET', '120000'); },
    (before) => { before.suite.bytes = Buffer.from('SECRET mismatched suite'); },
    (before) => { before.managed.push(file('.standards/old-only', 'SECRET duplicate')); },
  ]) {
    // Buffers are private copies, rather than shared views or structured-clone Uint8Arrays.
    const before = { ...f.before, managed: f.before.managed.map((r) => file(r.path, r.bytes, r.mode)),
      suite: file(f.before.suite.path, f.before.suite.bytes, f.before.suite.mode) };
    const args = [structuredClone(f.args[0]), Buffer.from(f.args[1]), f.args[2],
      { ...f.args[3] }, structuredClone(f.args[4]),
      f.args[5].map((r) => ({ path: r.path, bytes: Buffer.from(r.bytes) }))];
    change(before, args);
    const snapshot = structuredClone([before, args]);
    let previous;
    for (let i = 0; i < 2; i++) {
      assert.throws(() => planMigration(f.root, f.head, before, ...args), (error) => {
        assert.equal(Object.getPrototypeOf(error), Error.prototype);
        assert.equal(error.message, 'Unable to plan migration');
        assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
        assert.notEqual(error, previous);
        assert.ok(!error.stack.includes('SECRET'));
        previous = error;
        return true;
      });
      assert.deepEqual(structuredClone([before, args]), snapshot);
    }
  }
});


test('planning needs no writes or logging, and rejects a bad pin before suite reads', (t) => {
  const f = fixture(t);
  for (const method of ['mkdtempSync', 'mkdirSync', 'writeFileSync', 'rmSync']) {
    t.mock.method(fs, method, () => { throw new Error('SECRET write'); });
  }
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
    t.mock.method(console, method, () => assert.fail('unexpected logging'));
  }
  try {
    assert.ok(planMigration(f.root, f.head, f.before, ...f.args).plan.length > 0);
    const read = t.mock.method(fs, 'readFileSync', () => {
      throw new Error('unexpected suite read');
    });
    const args = [...f.args];
    args[1] = Buffer.from('SECRET invalid JSON and pin');
    assert.throws(() => planMigration(f.root, f.head, f.before, ...args),
      { message: 'Unable to plan migration' });
    assert.equal(read.mock.callCount(), 0);
  } finally {
    t.mock.restoreAll();
  }
});
