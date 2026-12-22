import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { captureInputs } from '../src/legacy-baseline.mjs';
import { planMigration } from '../src/plan-migration.mjs';
import { revalidatePlan } from '../src/revalidate-plan.mjs';
import { assemblePayload } from '../src/assemble-payload.mjs';
import { planManifest } from '../src/plan-manifest.mjs';
import { planSuite } from '../src/plan-suite.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.revalidate-plan-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  const git = (args, input) => fixtureGit(args, { cwd: root, env, input, encoding: 'utf8' });
  git(['init', '--quiet', '--object-format=sha1']);
  let sequence = 0;
  function commit(records) {
    function tree(entries, prefix = '') {
      const groups = new Map();
      for (const entry of entries) {
        const name = entry.path.slice(prefix.length).split('/')[0];
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(entry);
      }
      return git(['mktree'], [...groups].sort(([a], [b]) => a.localeCompare(b))
        .map(([name, group]) => {
          const entry = group[0];
          return entry.path === prefix + name
            ? `${entry.mode ?? '100644'} blob ${fixtureBlob(root, git, entry.bytes)}\t${name}\n`
            : `040000 tree ${tree(group, prefix + name + '/')}\t${name}\n`;
        }).join(''));
    }
    return git(['commit-tree', tree(records)], `fixture ${sequence++}\n`);
  }
  const catalog = { base: { default: '2.0.0', versions: { '2.0.0': {
    paths: ['.standards/base/data'], requires: {}, options: {}, conflicts: [],
  } } } };
  const bytes = Buffer.from(JSON.stringify(catalog));
  const revision = 'a'.repeat(40);
  const pin = { revision, sha256: digest(bytes) };
  const manifest = { schema: 2, components: { base: { version: '2.0.0' } } };
  const payload = [{ path: '.standards/base/data', bytes: Buffer.from([0, 255, 10]) }];
  const expected = { ...pin, checks: ['base'], files: payload.map(({ path, bytes }) => ({
    path, type: 'file', sha256: digest(bytes),
  })) };
  const args = [manifest, bytes, revision, pin, expected, payload];
  const records = [
    { path: 'ci/suites.json', bytes: Buffer.from(JSON.stringify({
      schema: 'ci-local/1', os_required: 'any', suites: [
        { id: 'install', required: true, run: ['npm ci'] },
      ],
    })), mode: '100755' },
    { path: '.standards/old', bytes: Buffer.from('old') },
  ];
  const head = commit(records);
  git(['read-tree', head]);
  fs.mkdirSync(path.join(root, 'ci'));
  fs.writeFileSync(path.join(root, 'ci/suites.json'), 'PRIVATE dirty suite');
  fs.writeFileSync(path.join(root, '.standards.json'), 'PRIVATE dirty manifest');
  const snapshot = () => ({
    suite: fs.readFileSync(path.join(root, 'ci/suites.json')),
    manifest: fs.readFileSync(path.join(root, '.standards.json')),
    index: fs.readFileSync(path.join(root, '.git/index')),
    status: git(['--no-optional-locks', 'status', '--porcelain']),
    inputs: structuredClone(args),
  });
  const before = captureInputs(root, head);
  const current = planMigration(root, head, before, ...args);
  return { root, git, commit, catalog, args, records, head, before, current, snapshot };
}

function refused(fn) {
  let caught;
  assert.throws(fn, (error) => {
    caught = error;
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Migration plan requires review');
    assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
    assert.equal(error.stack.includes('PRIVATE'), false);
    return true;
  });
  return caught;
}

test('exact snapshot returns only fresh capture and current plan without writes or logging', (t) => {
  const f = fixture(t);
  const snapshot = f.snapshot();
  const reviewed = JSON.stringify(f.current);
  for (const method of ['mkdtempSync', 'mkdirSync', 'writeFileSync', 'rmSync']) {
    t.mock.method(fs, method, () => assert.fail('unexpected write'));
  }
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
    t.mock.method(console, method, () => assert.fail('unexpected logging'));
  }
  try {
    const result = revalidatePlan(f.root, f.head, reviewed, ...f.args);
    assert.deepEqual(Object.keys(result), ['before', 'current']);
    assert.deepEqual(result, { before: f.before, current: f.current });
    assert.notEqual(result.before, f.before);
    assert.notEqual(result.before.suite.bytes, f.before.suite.bytes);
    assert.ok(result.current.plan.length > 0);
  } finally {
    t.mock.restoreAll();
  }
  assert.deepEqual(f.snapshot(), snapshot);
});

test('accepts an exact empty repeat', (t) => {
  const f = fixture(t);
  const [manifest, , , , expected, payload] = f.args;
  const records = [
    ...assemblePayload(manifest, f.catalog, expected, payload),
    planManifest(null, manifest, f.catalog).after,
    planSuite(f.root, f.head, f.before.suite).after,
  ];
  const commit = f.commit(records);
  const before = captureInputs(f.root, commit);
  const current = planMigration(f.root, commit, before, ...f.args);
  assert.deepEqual(current.plan, []);
  const snapshot = f.snapshot();
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(revalidatePlan(f.root, commit, JSON.stringify(current), ...f.args), { before, current });
  }
  assert.deepEqual(f.snapshot(), snapshot);
});

test('rejects stale commit, edited or reformatted review, non-strings and helper failures with fresh errors', (t) => {
  const f = fixture(t);
  const reviewed = JSON.stringify(f.current);
  const distinct = f.commit(f.records);
  assert.notEqual(distinct, f.head);
  assert.equal(f.git(['rev-parse', `${distinct}^{tree}`]), f.git(['rev-parse', `${f.head}^{tree}`]));
  const altered = structuredClone(f.current);
  altered.plan = [];
  const reordered = { plan: f.current.plan, preview: f.current.preview,
    resolved: f.current.resolved, commit: f.current.commit };
  const cases = [
    () => revalidatePlan(f.root, distinct, reviewed, ...f.args),
    ...[JSON.stringify(altered), reviewed + '\n', JSON.stringify(f.current, null, 2),
      JSON.stringify(reordered), new String(reviewed), f.current, null, undefined, 123]
      .map((review) => () => revalidatePlan(f.root, f.head, review, ...f.args)),
    () => revalidatePlan(f.root, 'PRIVATE invalid commit', reviewed, ...f.args),
    () => revalidatePlan(f.root, f.head, reviewed, ...f.args.slice(0, 3),
      { ...f.args[3], sha256: 'b'.repeat(64) }, ...f.args.slice(4)),
  ];
  const snapshot = f.snapshot();
  let previous;
  for (const run of cases) {
    for (let i = 0; i < 2; i++) {
      const error = refused(run);
      assert.notEqual(error, previous);
      previous = error;
      assert.deepEqual(f.snapshot(), snapshot);
    }
  }
});
