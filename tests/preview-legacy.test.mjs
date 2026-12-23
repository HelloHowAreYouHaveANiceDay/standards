import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { previewLegacy } from '../src/preview-legacy.mjs';
import { captureLegacy, captureInputs, summarizeLegacy } from '../src/legacy-baseline.mjs';
import { planMigration } from '../src/plan-migration.mjs';
import { compareMapping } from '../src/compare-mapping.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const legacy = JSON.stringify({ profiles: {
  base: '1.2.3', 'rust-base': '1.2.3', 'rust-unsafe': '1.2.3',
} });
function fixture(t, manifest = legacy, vendor = true, suite = true) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.preview-legacy-test-'));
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
function check(f) {
  const before = disk(f.root);
  const inputs = structuredClone(f.args);
  const result = previewLegacy(f.root, f.commit, ...f.args);
  assert.equal(result instanceof Promise, false);
  assert.deepEqual(Object.keys(result), ['baseline', 'mapping', 'current']);
  assert.deepEqual(result.baseline, summarizeLegacy(f.root, f.commit));
  assert.deepEqual(result.current, planMigration(f.root, f.commit, captureInputs(f.root, f.commit), ...f.args));
  assert.deepEqual(previewLegacy(f.root, f.commit, ...f.args), result);
  assert.deepEqual(structuredClone(f.args), inputs);
  assert.deepEqual(disk(f.root), before);
  assert.ok(result.current.plan.length);
  return result;
}

test('pinned Rust unsafe loss and retention use the same mapping semantics and exact plans', (t) => {
  const f = fixture(t);
  let result = check(f);
  assert.deepEqual(result.mapping, compareMapping(JSON.parse(legacy), true, f.args[0], f.catalog));
  assert.deepEqual(result.mapping, { status: 'review', baseline: 'mapped', missing: [], added: [], changed: ['rust'] });
  f.args[0].components.rust.unsafe = true;
  result = check(f);
  assert.equal(result.mapping.status, 'matched');
  assert.equal(result.baseline.status, 'review');
  fs.writeFileSync(path.join(f.root, '.standards.json'), 'PRIVATE uncommitted drift');
  assert.deepEqual(check(f), result);
});

test('missing, duplicate-key and empty legacy evidence retain review and valid plans', (t) => {
  for (const [manifest, vendor, status] of [
    [null, true, 'review'],
    ['{"profiles":{"base":"1.2.3"},"profiles":{"base":"1.2.3"}}', true, 'review'],
    [null, false, 'empty'],
  ]) {
    const f = fixture(t, manifest, vendor);
    const result = check(f);
    assert.equal(captureLegacy(f.root, f.commit).plan.status, status);
    assert.deepEqual(result.mapping, { status: 'review', baseline: status,
      missing: [], added: ['base', 'rust'], changed: [] });
  }
});

test('helper refusals throw fresh redacted errors without writes or logging', (t) => {
  const good = fixture(t);
  const missingSuite = fixture(t, legacy, true, false);
  const badPin = [...good.args];
  badPin[3] = { ...badPin[3], sha256: 'b'.repeat(64) };
  const badManifest = [...good.args];
  badManifest[0] = { schema: 2, components: { PRIVATE: { version: 'SECRET' } } };
  const cases = [
    [good.root, good.commit, ...badPin],
    [good.root, 'PRIVATE invalid commit', ...good.args],
    [good.root, '0'.repeat(40), ...good.args],
    [missingSuite.root, missingSuite.commit, ...missingSuite.args],
    [good.root, good.commit, ...badManifest],
  ];
  const before = disk(good.root);
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
    t.mock.method(console, method, () => assert.fail('unexpected logging'));
  }
  for (const method of ['mkdtempSync', 'mkdirSync', 'writeFileSync', 'rmSync']) {
    t.mock.method(fs, method, () => assert.fail('unexpected write'));
  }
  try {
    let previous;
    for (const args of cases) for (let repeat = 0; repeat < 2; repeat++) {
      assert.throws(() => previewLegacy(...args), (error) => {
        assert.equal(Object.getPrototypeOf(error), Error.prototype);
        assert.equal(error.message, 'Unable to preview legacy migration');
        assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
        assert.notEqual(error, previous);
        assert.doesNotMatch(error.stack, /PRIVATE|SECRET/);
        previous = error;
        return true;
      });
    }
    check(good);
    assert.deepEqual(disk(good.root), before);
  } finally {
    t.mock.restoreAll();
  }
});
