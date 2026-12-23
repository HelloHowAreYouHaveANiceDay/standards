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
import { revalidatePlan } from '../src/revalidate-plan.mjs';
import { requireCleanBaseline } from '../src/legacy-baseline.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const legacy = JSON.stringify({ profiles: {
  base: '1.2.3', 'rust-base': '1.2.3', 'rust-unsafe': '1.2.3',
} });
function fixture(t, manifest = legacy, vendor = true, suite = true) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.revalidate-dry-run-test-'));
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
function refused(fn) {
  let caught;
  assert.throws(fn, (error) => {
    caught = error;
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to revalidate dry run');
    assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
    assert.doesNotMatch(error.stack, /PRIVATE/);
    return true;
  });
  return caught;
}

test('real CLI handoff preserves full, partial, reduced and unknown diagnostics without writes', (t) => {
  for (const manifest of [legacy, null]) {
    const f = fixture(t, manifest);
    for (const unknown of [false, true]) {
      const r = request(f);
      if (unknown) r.evidence = { commit: f.commit, rules: null, protection: null, bypass: null };
      const stdout = cli(f, r);
      const args = inputs(f, r);
      const before = disk(f.root);
      const supplied = structuredClone(args);
      const fresh = reviewEnforcement(...args);
      const planText = JSON.stringify(fresh.migration.policy.result.preview.current);
      assert.deepEqual(revalidatePlan(f.root, f.commit, planText, ...f.args).current,
        fresh.migration.policy.result.preview.current);
      for (const method of ['mkdtempSync', 'mkdirSync', 'writeFileSync', 'rmSync']) {
        t.mock.method(fs, method, () => assert.fail('unexpected write'));
      }
      for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
        t.mock.method(console, method, () => assert.fail('unexpected logging'));
      }
      try {
        for (let i = 0; i < 2; i++) {
          const result = revalidateDryRun(stdout, ...args);
          assert.equal(result instanceof Promise, false);
          assert.deepEqual(Object.keys(result), ['review', 'planText']);
          assert.deepEqual(result, { review: fresh, planText });
          assert.notEqual(result.review, fresh);
          assert.notEqual(result.review.migration, fresh.migration);
          assert.match(JSON.stringify(result.review), /live-rules-unverified/);
          if (manifest === null) assert.match(JSON.stringify(result.review), /manifest-missing/);
          if (unknown) assert.deepEqual(result.review.enforcement,
            { rules: null, protection: null, bypass: null });
          assert.match(JSON.stringify(result.review), /reduced/);
        }
      } finally { t.mock.restoreAll(); }
      assert.deepEqual(structuredClone(args), supplied);
      assert.deepEqual(disk(f.root), before);
    }
  }
});

test('rejects malformed framing and edited full reviews with fresh generic errors', (t) => {
  const f = fixture(t);
  const r = request(f);
  const stdout = cli(f, r);
  const review = JSON.parse(stdout);
  const edited = structuredClone(review);
  edited.enforcement.rules = null;
  const invalid = [undefined, null, 1, {}, Buffer.from(stdout), new String(stdout), '', '\n',
    stdout.slice(0, -1), stdout.slice(0, -1) + '\r\n', stdout + '\n', ' ' + stdout,
    JSON.stringify(review, null, 2) + '\n', JSON.stringify(edited) + '\n',
    JSON.stringify({ enforcement: review.enforcement, migration: review.migration }) + '\n'];
  const before = disk(f.root);
  const seen = new Set();
  for (const value of invalid) {
    for (let i = 0; i < 2; i++) {
      const error = refused(() => revalidateDryRun(value, ...inputs(f, r)));
      assert.equal(seen.has(error), false);
      seen.add(error);
    }
  }
  assert.deepEqual(disk(f.root), before);
});

test('rejects changed enforcement, policy and preserved paths even when the inner plan matches', (t) => {
  const f = fixture(t);
  const r = request(f);
  const stdout = cli(f, r);
  const original = JSON.parse(stdout).migration.policy.result.preview.current;
  const changed = [];
  for (const key of ['rules', 'protection', 'bypass']) {
    const value = structuredClone(r);
    value.evidence[key] = 'PRIVATE changed evidence';
    changed.push(value);
  }
  const paths = structuredClone(r);
  paths.paths = paths.paths.filter((value) => value !== 'missing');
  changed.push(paths);
  const policy = structuredClone(r);
  policy.targetPolicy.base = { severity: 'advisory', hosts: ['macos'] };
  changed.push(policy);
  const prior = structuredClone(r);
  prior.prior.policy.base.hosts = ['macos'];
  changed.push(prior);
  const before = disk(f.root);
  for (const value of changed) {
    const args = inputs(f, value);
    const fresh = reviewEnforcement(...args);
    assert.deepEqual(fresh.migration.policy.result.preview.current, original);
    assert.notEqual(JSON.stringify(fresh) + '\n', stdout);
    refused(() => revalidateDryRun(stdout, ...args));
  }
  const pin = inputs(f, r);
  pin[7] = { ...pin[7], sha256: '0'.repeat(64) };
  refused(() => revalidateDryRun(stdout, ...pin));
  assert.deepEqual(disk(f.root), before);
});

test('rejects dirty checkout and moved HEAD despite matching captured review', (t) => {
  for (const mutation of ['dirty', 'head']) {
    const f = fixture(t);
    const r = request(f);
    const stdout = cli(f, r);
    if (mutation === 'dirty') fs.writeFileSync(path.join(f.root, 'wrapper.sh'), 'PRIVATE local work');
    else {
      const tree = f.git(['rev-parse', `${f.commit}^{tree}`]);
      const next = f.git(['commit-tree', tree, '-p', f.commit], 'next\n');
      f.git(['update-ref', 'HEAD', next]);
    }
    assert.equal(expected(f, r), stdout);
    const before = disk(f.root);
    refused(() => revalidateDryRun(stdout, ...inputs(f, r)));
    assert.deepEqual(disk(f.root), before);
  }
});
