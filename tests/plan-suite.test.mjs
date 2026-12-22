import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { planSuite } from '../src/plan-suite.mjs';
import { previewSuite } from '../src/preview-suite.mjs';
import { planBlobs } from '../src/plan-blobs.mjs';

const gate = { id: 'standards', required: true, os: 'any', timeout_min: 30,
  run: ['node .standards/check.mjs'] };
const manifest = { schema: 'ci-local/1', os_required: 'any', metadata: { label: '雪🙂' },
  suites: [{ id: 'install', required: true, run: ['npm ci'] }] };
const record = (bytes, mode = '100644') => ({ path: 'ci/suites.json', mode, bytes: Buffer.from(bytes) });

function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), 'plan-suite-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  const git = (args, input) => fixtureGit(args, { cwd: root, env, input, encoding: 'utf8' });
  git(['init', '--quiet', '--object-format=sha1']);
  const tree = (entries) => git(['mktree'], entries);
  const pin = (bytes, mode = '100644') => {
    const entries = bytes === undefined ? '' : `040000 tree ${tree(
      `${mode} blob ${fixtureBlob(root, git, bytes)}\tsuites.json\n`)}\tci\n`;
    return git(['commit-tree', tree(entries)], 'fixture\n');
  };
  return { root, git, pin };
}

function snapshot(root) {
  const files = {};
  function visit(directory, prefix = '') {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) visit(join(directory, entry.name), name + '/');
      else files[name] = readFileSync(join(directory, entry.name)).toString('base64');
    }
  }
  visit(root);
  return files;
}

function rejected(run) {
  let previous;
  for (let i = 0; i < 2; i++) {
    assert.throws(run, (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to plan suite');
      assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
      assert.notEqual(error, previous);
      previous = error;
      return true;
    });
  }
}

test('inserts exact UTF-8 preview bytes and Git deltas, preserving trusted modes', (t) => {
  const f = fixture(t);
  const bytes = Buffer.from(JSON.stringify(manifest, null, 4).replaceAll('\n', '\r\n') + '\r\n');
  const commit = f.pin(bytes);
  for (const mode of ['100644', '100755']) {
    const before = Object.freeze(record(bytes, mode));
    const original = Buffer.from(before.bytes);
    const disk = snapshot(f.root);
    const result = planSuite(f.root, commit, before);
    assert.deepEqual(Object.keys(result), ['preview', 'after', 'plan']);
    assert.deepEqual(result.preview, previewSuite(f.root, commit));
    assert.equal(result.preview.action, 'insert');
    assert.deepEqual(result.after, record(JSON.stringify(result.preview.manifest, null, 2) + '\n', mode));
    const oid = (input) => f.git(['hash-object', '--stdin', '--no-filters'], input);
    assert.deepEqual(result.plan, [{ path: before.path,
      before: { mode, oid: oid(bytes) }, after: { mode, oid: oid(result.after.bytes) } }]);
    assert.deepEqual(result.plan, planBlobs([before], [result.after]));
    assert.deepEqual(before.bytes, original);
    assert.deepEqual(snapshot(f.root), disk);
  }
});

test('copies existing gate bytes without reformatting in either mode', (t) => {
  const f = fixture(t);
  const input = { ...manifest, suites: [gate, ...manifest.suites] };
  for (const mode of ['100644', '100755']) {
    for (const text of [JSON.stringify(input), JSON.stringify(input, null, '\t').replaceAll('\n', '\r\n') + '\r\n\r\n']) {
      const before = record(text, mode);
      const commit = f.pin(before.bytes, mode);
      const disk = snapshot(f.root);
      const result = planSuite(f.root, commit, before);
      assert.deepEqual(result.preview, previewSuite(f.root, commit));
      assert.equal(result.preview.action, 'unchanged');
      assert.deepEqual(result.after, before);
      assert.notEqual(result.after, before);
      assert.notEqual(result.after.bytes, before.bytes);
      assert.deepEqual(result.plan, []);
      assert.deepEqual(snapshot(f.root), disk);
    }
  }
});

test('rejects absent, conflicting, malformed and unsupported suites and invalid commits', (t) => {
  const f = fixture(t);
  for (const text of [undefined, '{', JSON.stringify({ ...manifest, schema: 'future' }),
    JSON.stringify({ ...manifest, suites: [{ ...gate, required: false }] })]) {
    const commit = f.pin(text);
    const disk = snapshot(f.root);
    rejected(() => planSuite(f.root, commit, record(text ?? '')));
    assert.deepEqual(snapshot(f.root), disk);
  }
  const before = record(JSON.stringify(manifest));
  f.pin(before.bytes);
  const disk = snapshot(f.root);
  for (const commit of ['HEAD', '0'.repeat(40), 'SECRET invalid commit', null]) {
    rejected(() => planSuite(f.root, commit, before));
  }
  assert.deepEqual(snapshot(f.root), disk);
});

test('requires one valid exact-path record and identical original bytes', (t) => {
  const f = fixture(t);
  const before = record(JSON.stringify(manifest));
  const commit = f.pin(before.bytes);
  const inherited = Object.create(before);
  const custom = Object.assign(Object.create({ secret: 'SECRET' }), before);
  const disk = snapshot(f.root);
  for (const value of [undefined, null, [], [before], {}, inherited, custom,
    { ...before, path: 'other.json' }, { ...before, path: './ci/suites.json' },
    { ...before, extra: 'SECRET' }, { path: before.path, bytes: before.bytes },
    ...['120000', '100600', 100644, null].map((mode) => ({ ...before, mode })),
    ...['SECRET', new Uint8Array(before.bytes), null].map((bytes) => ({ ...before, bytes })),
    record(JSON.stringify(manifest, null, 2)), record(before.bytes.toString() + '\n')]) {
    rejected(() => planSuite(f.root, commit, value));
  }
  const nullPrototype = Object.assign(Object.create(null), before);
  assert.equal(planSuite(f.root, commit, nullPrototype).preview.action, 'insert');
  assert.deepEqual(snapshot(f.root), disk);
});

test('results and inputs remain independent across mutations', (t) => {
  const f = fixture(t);
  for (const suites of [manifest.suites, [gate, ...manifest.suites]]) {
    const before = Object.freeze(record(JSON.stringify({ ...manifest, suites })));
    const original = Buffer.from(before.bytes);
    const commit = f.pin(before.bytes);
    const first = planSuite(f.root, commit, before);
    const second = planSuite(f.root, commit, before);
    const saved = planSuite(f.root, commit, before);
    assert.notEqual(first.preview.manifest, second.preview.manifest);
    first.preview.manifest.metadata.label = 'changed';
    first.after.bytes.fill(0);
    first.after.mode = 'changed';
    if (first.plan.length) {
      first.plan[0].before.oid = 'changed';
      first.plan[0].after.mode = 'changed';
    }
    first.plan.push({});
    assert.deepEqual(before.bytes, original);
    assert.deepEqual(second, saved);
    before.bytes.fill(0);
    assert.deepEqual(second, saved);
  }
});
