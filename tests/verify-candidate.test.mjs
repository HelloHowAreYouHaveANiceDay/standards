import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { captureInputs } from '../src/legacy-baseline.mjs';
import { planMigration } from '../src/plan-migration.mjs';
import { verifyCandidate } from '../src/verify-candidate.mjs';
import { assemblePayload } from '../src/assemble-payload.mjs';
import { planManifest } from '../src/plan-manifest.mjs';
import { planSuite } from '../src/plan-suite.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.verify-candidate-test-'));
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
    paths: ['.standards/base/data', '.standards/ci-local/allowed_signers.org'], requires: {}, options: {}, conflicts: [],
  } } } };
  const bytes = Buffer.from(JSON.stringify(catalog));
  const revision = 'a'.repeat(40);
  const pin = { revision, sha256: digest(bytes) };
  const manifest = { schema: 2, components: { base: { version: '2.0.0' } } };
  const signer = { path: '.standards/ci-local/allowed_signers.org',
    bytes: Buffer.from('person namespaces="ci-result@hhay" valid-before="20300101" ssh-ed25519 fixture\n') };
  const payload = [{ path: '.standards/base/data', bytes: Buffer.from([0, 255, 10]) }, signer];
  const expected = { ...pin, checks: ['base'], files: payload.map(({ path, bytes }) => ({
    path, type: 'file', sha256: digest(bytes),
  })) };
  const args = [manifest, bytes, revision, pin, expected, payload];
  const records = [
    signer,
    { path: 'AGENTS.md', bytes: Buffer.from('PRIVATE guidance\n') },
    { path: 'custom', bytes: Buffer.from('PRIVATE custom\n') },
    { path: 'ci/suites.json', bytes: Buffer.from(JSON.stringify({
      schema: 'ci-local/1', os_required: 'any', suites: [
        { id: 'install', required: true, run: ['npm ci'] },
      ],
    })), mode: '100755' },
    { path: '.standards/old', bytes: Buffer.from('old') },
  ];
  const head = commit(records);
  git(['update-ref', 'HEAD', head]);
  git(['read-tree', head]);
  fs.mkdirSync(path.join(root, 'ci'));
  fs.writeFileSync(path.join(root, 'ci/suites.json'), 'PRIVATE dirty suite');
  fs.writeFileSync(path.join(root, '.standards.json'), 'PRIVATE dirty manifest');
  const snapshot = () => ({
    head: git(['rev-parse', 'HEAD']),
    suite: fs.readFileSync(path.join(root, 'ci/suites.json')),
    manifest: fs.readFileSync(path.join(root, '.standards.json')),
    index: fs.readFileSync(path.join(root, '.git/index')),
    status: git(['--no-optional-locks', 'status', '--porcelain']),
    inputs: structuredClone(args),
  });
  const before = captureInputs(root, head);
  const current = planMigration(root, head, before, ...args);
  const candidateRecords = [
    ...records.filter(({ path }) => path === 'AGENTS.md' || path === 'custom'),
    ...assemblePayload(manifest, catalog, expected, payload),
    planManifest(null, manifest, catalog).after,
    planSuite(root, head, before.suite).after,
  ];
  const candidate = commit(candidateRecords);
  return { root, git, commit, args, records, head, current, snapshot, candidateRecords, candidate };
}

function guarded(t, run) {
  for (const method of ['mkdtempSync', 'mkdirSync', 'writeFileSync', 'rmSync']) {
    t.mock.method(fs, method, () => assert.fail('unexpected write'));
  }
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
    t.mock.method(console, method, () => assert.fail('unexpected logging'));
  }
  try {
    return run();
  } finally {
    t.mock.restoreAll();
  }
}

test('verifies a nonempty reviewed migration without writes, logging or input mutation', (t) => {
  const f = fixture(t);
  assert.ok(f.current.plan.length > 0);
  const snapshot = f.snapshot();
  const paths = Object.freeze(['custom']);
  guarded(t, () => {
    assert.equal(verifyCandidate(f.root, f.head, f.candidate, paths,
      JSON.stringify(f.current), ...f.args), true);
  });
  assert.deepEqual(paths, ['custom']);
  assert.deepEqual(f.snapshot(), snapshot);
});

test('verifies an empty review with the same commit or a different commit with an identical tree', (t) => {
  const f = fixture(t);
  const current = planMigration(f.root, f.candidate, captureInputs(f.root, f.candidate), ...f.args);
  assert.deepEqual(current.plan, []);
  const identical = f.commit(f.candidateRecords);
  assert.notEqual(identical, f.candidate);
  assert.equal(f.git(['rev-parse', `${identical}^{tree}`]),
    f.git(['rev-parse', `${f.candidate}^{tree}`]));
  const snapshot = f.snapshot();
  guarded(t, () => {
    for (const candidate of [f.candidate, identical]) {
      assert.equal(verifyCandidate(f.root, f.candidate, candidate, ['custom'],
        JSON.stringify(current), ...f.args), true);
    }
  });
  assert.deepEqual(f.snapshot(), snapshot);
});

test('rejects edited review, foreign deltas, missing commits and changed pins with fresh redacted errors', (t) => {
  const f = fixture(t);
  const reviewed = JSON.stringify(f.current);
  const altered = structuredClone(f.current);
  altered.plan = [];
  const foreign = f.commit([...f.candidateRecords,
    { path: 'foreign', bytes: Buffer.from('PRIVATE foreign delta') }]);
  const empty = planMigration(f.root, f.candidate, captureInputs(f.root, f.candidate), ...f.args);
  const changedGuidance = f.commit(f.candidateRecords.map((record) => record.path === 'AGENTS.md'
    ? { ...record, bytes: Buffer.from('PRIVATE changed guidance') } : record));
  const changedPin = [...f.args];
  changedPin[3] = { ...f.args[3], sha256: 'b'.repeat(64) };
  const cases = [
    [f.head, f.candidate, ['custom'], JSON.stringify(altered), f.args],
    [f.head, f.candidate, ['custom'], reviewed + '\n', f.args],
    [f.head, foreign, ['custom'], reviewed, f.args],
    [f.candidate, foreign, ['custom'], JSON.stringify(empty), f.args],
    [f.head, changedGuidance, ['custom'], reviewed, f.args],
    [f.candidate, changedGuidance, ['custom'], JSON.stringify(empty), f.args],
    [f.head, f.head, ['custom'], reviewed, f.args],
    ['0'.repeat(40), f.candidate, ['custom'], reviewed, f.args],
    [f.head, '0'.repeat(40), ['custom'], reviewed, f.args],
    [f.head, f.candidate, ['custom'], reviewed, changedPin],
    [f.head, f.candidate, ['../PRIVATE'], reviewed, f.args],
  ];
  const snapshot = f.snapshot();
  let previous;
  guarded(t, () => {
    for (const [commit, candidate, paths, review, args] of cases) {
      for (let i = 0; i < 2; i++) {
        assert.throws(() => verifyCandidate(f.root, commit, candidate, paths, review, ...args), (error) => {
          assert.equal(Object.getPrototypeOf(error), Error.prototype);
          assert.equal(error.message, 'Unable to verify migration candidate');
          assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
          assert.equal(error.stack.includes('PRIVATE'), false);
          assert.notEqual(error, previous);
          previous = error;
          return true;
        });
        assert.deepEqual(f.snapshot(), snapshot);
      }
    }
  });
});
