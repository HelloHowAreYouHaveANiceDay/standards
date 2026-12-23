import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { captureInputs, requireCleanBaseline } from '../src/legacy-baseline.mjs';
import { planMigration } from '../src/plan-migration.mjs';
import { stageReviewed } from '../src/stage-reviewed.mjs';
import { assemblePayload } from '../src/assemble-payload.mjs';
import { planManifest } from '../src/plan-manifest.mjs';
import { planSuite } from '../src/plan-suite.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

function fixture(t, empty = false, legacy = null) {
  const owned = fs.realpathSync.native(fs.mkdtempSync(path.join(process.cwd(), '.stage-reviewed-test-')));
  const root = path.join(owned, 'source');
  const temp = path.join(owned, 'temp');
  fs.mkdirSync(root);
  fs.mkdirSync(temp);
  // Keep temporary indexes private: other test files inventory the host temp directory.
  const saved = Object.fromEntries(['TMPDIR', 'TEMP', 'TMP'].map((key) => [key, process.env[key]]));
  for (const key of Object.keys(saved)) process.env[key] = temp;
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(owned, { recursive: true, force: true });
  });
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
  ];
  if (legacy) {
    records.push(payload[0], { path: '.standards.json', bytes: Buffer.from(JSON.stringify({
      profiles: legacy.multiple ? { base: '1.8.0', 'ci-local': '1.8.0' } : { base: '1.8.0' },
    })) });
    const sums = (files) => Buffer.from(files.map(({ path, bytes }) => `${digest(bytes)}  ${path}\n`).join(''));
    records.push({ path: '.standards/base.SHA256SUMS',
      bytes: sums(legacy.multiple ? [payload[0]] : payload) });
    if (legacy.multiple) records.push({ path: '.standards/ci-local.SHA256SUMS', bytes: sums([signer]) });
    legacy.edit?.(records, sums, payload);
  }
  const head = commit(records);
  git(['update-ref', 'HEAD', head]);
  const before = captureInputs(root, head);
  const candidateRecords = [
    ...records.filter(({ path }) => path === 'AGENTS.md' || path === 'custom'),
    ...assemblePayload(manifest, catalog, expected, payload),
    planManifest(null, manifest, catalog).after,
    planSuite(root, head, before.suite).after,
  ];
  const candidate = commit(candidateRecords);
  const base = empty ? candidate : head;
  git(['update-ref', 'HEAD', base]);
  // Populate and clean the fixture before exercising the clean-baseline guard.
  git(['read-tree', '--reset', '-u', base]);
  const reviewed = JSON.stringify(planMigration(root, base, captureInputs(root, base), ...args));
  assert.equal(requireCleanBaseline(root, base), true);
  const run = (inspect, paths = ['custom'], review = reviewed, inputs = args) =>
    stageReviewed(root, base, paths, review, ...inputs, inspect);
  return { root, git, args, base, reviewed, run };
}

function snapshot(root, prefix = '') {
  return fs.readdirSync(path.join(root, prefix)).sort().flatMap((name) => {
    const relative = path.join(prefix, name);
    const stat = fs.lstatSync(path.join(root, relative));
    return stat.isDirectory() ? [[relative, 'directory'], ...snapshot(root, relative)]
      : [[relative, stat.mode, fs.readFileSync(path.join(root, relative)).toString('hex')]];
  });
}

function rejected(run) {
  let previous;
  for (let i = 0; i < 2; i++) assert.throws(run, (error) => {
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to stage reviewed migration');
    assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
    assert.equal(error.stack.includes('PRIVATE'), false);
    assert.notEqual(error, previous);
    previous = error;
    return true;
  });
}

function silent(t, run) {
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
    t.mock.method(console, method, () => assert.fail('unexpected logging'));
  }
  try { return run(); } finally { t.mock.restoreAll(); }
}

for (const empty of [false, true]) {
  test(`inspects verified ${empty ? 'empty' : 'nonempty'} candidate once and cleans before returning`, (t) => {
    const f = fixture(t, empty);
    const before = snapshot(f.root);
    const inputs = structuredClone(f.args);
    const result = Object.freeze({ inspected: true });
    let clone;
    let candidate;
    let calls = 0;
    const read = (root, args) => fixtureGit(args, { cwd: root, encoding: 'utf8' });
    assert.equal(silent(t, () => f.run((directory, base, oid) => {
      calls++;
      clone = directory;
      candidate = oid;
      assert.notEqual(clone, f.root);
      assert.equal(base, f.base);
      assert.equal(oid === base, empty);
      assert.equal(read(clone, ['cat-file', '-t', oid]), 'commit');
      assert.equal(read(clone, ['show', `${oid}:custom`]), 'PRIVATE custom');
      assert.equal(read(clone, ['show', `${oid}:AGENTS.md`]), 'PRIVATE guidance');
      assert.deepEqual(fs.readdirSync(clone), ['.git']);
      assert.deepEqual(planMigration(clone, oid, captureInputs(clone, oid), ...f.args).plan, []);
      assert.equal(requireCleanBaseline(f.root, f.base), true);
      return result;
    })), result);
    assert.equal(calls, 1);
    assert.equal(fs.existsSync(path.dirname(clone)), false);
    if (!empty) assert.throws(() => f.git(['cat-file', '-t', candidate]));
    assert.deepEqual(snapshot(f.root), before);
    assert.deepEqual(structuredClone(f.args), inputs);
  });
}

test('rejects edited review, changed pin and nonfunction inspector before clone creation', (t) => {
  const f = fixture(t);
  const before = snapshot(f.root);
  const changed = [...f.args];
  changed[3] = { ...f.args[3], sha256: 'b'.repeat(64) };
  const edited = JSON.parse(f.reviewed);
  edited.plan = [];
  let calls = 0;
  let creations = 0;
  t.mock.method(fs, 'mkdtempSync', () => { creations++; throw new Error('PRIVATE creation'); });
  const inspect = () => { calls++; };
  rejected(() => f.run(inspect, ['custom'], JSON.stringify(edited)));
  rejected(() => f.run(inspect, ['custom'], f.reviewed + '\n'));
  rejected(() => f.run(inspect, ['custom'], f.reviewed, changed));
  for (const inspect of [null, undefined, {}, 42]) rejected(() => f.run(inspect));
  t.mock.restoreAll();
  assert.equal(calls, 0);
  assert.equal(creations, 0);
  assert.deepEqual(snapshot(f.root), before);
});

test('rejects dirty source before creating a clone and preserves the dirt', (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.root, 'custom'), 'PRIVATE dirty source');
  const before = snapshot(f.root);
  let calls = 0;
  let creations = 0;
  t.mock.method(fs, 'mkdtempSync', () => { creations++; throw new Error('PRIVATE creation'); });
  rejected(() => f.run(() => { calls++; }));
  t.mock.restoreAll();
  assert.equal(calls, 0);
  assert.equal(creations, 0);
  assert.deepEqual(snapshot(f.root), before);
});

test('rejects invalid custom paths without inspection and cleans allocated clones', (t) => {
  const f = fixture(t);
  const before = snapshot(f.root);
  const owned = [];
  const create = fs.mkdtempSync;
  t.mock.method(fs, 'mkdtempSync', (...args) => {
    const directory = create(...args);
    owned.push(directory);
    return directory;
  });
  let calls = 0;
  rejected(() => f.run(() => { calls++; }, ['../PRIVATE']));
  t.mock.restoreAll();
  assert.equal(calls, 0);
  assert.ok(owned.length > 0);
  for (const directory of owned) assert.equal(fs.existsSync(directory), false);
  assert.deepEqual(snapshot(f.root), before);
});

test('cleans throwing inspectors and thenable results with fresh redacted errors', (t) => {
  const f = fixture(t);
  const before = snapshot(f.root);
  const clones = [];
  let calls = 0;
  silent(t, () => {
    for (const fail of [() => { throw new Error('PRIVATE inspector'); }, () => ({ then() {} })]) {
      rejected(() => f.run((clone) => {
        calls++;
        clones.push(clone);
        return fail();
      }));
    }
  });
  assert.equal(calls, 4);
  for (const clone of clones) assert.equal(fs.existsSync(path.dirname(clone)), false);
  assert.deepEqual(snapshot(f.root), before);
});

test('source drift during inspection prevents success after cleanup and remains untouched', (t) => {
  const f = fixture(t);
  let clone;
  let calls = 0;
  const before = snapshot(f.root);
  const file = path.join(f.root, 'custom');
  assert.throws(() => f.run((directory) => {
    clone = directory;
    calls++;
    fs.writeFileSync(file, 'PRIVATE drift during inspection');
    return 42;
  }), { message: 'Unable to stage reviewed migration' });
  assert.equal(calls, 1);
  assert.equal(fs.existsSync(path.dirname(clone)), false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'PRIVATE drift during inspection');
  const after = snapshot(f.root);
  assert.deepEqual(after.filter(([name]) => name !== 'custom'), before.filter(([name]) => name !== 'custom'));
});

test('fresh source check prevents inspection when source drifts during clone creation', (t) => {
  const f = fixture(t);
  const before = snapshot(f.root);
  const create = fs.mkdtempSync;
  const owned = [];
  t.mock.method(fs, 'mkdtempSync', (...args) => {
    const directory = create(...args);
    owned.push(directory);
    if (path.basename(directory).startsWith('migration-clone-')) {
      fs.writeFileSync(path.join(f.root, 'custom'), 'PRIVATE drift before inspection');
    }
    return directory;
  });
  let calls = 0;
  rejected(() => f.run(() => { calls++; }));
  t.mock.restoreAll();
  assert.equal(calls, 0);
  for (const directory of owned) assert.equal(fs.existsSync(directory), false);
  assert.equal(fs.readFileSync(path.join(f.root, 'custom'), 'utf8'), 'PRIVATE drift before inspection');
  assert.deepEqual(snapshot(f.root).filter(([name]) => name !== 'custom'),
    before.filter(([name]) => name !== 'custom'));
});

test('checks the source again after clone cleanup before returning the result', (t) => {
  const f = fixture(t);
  const remove = fs.rmSync;
  let clone;
  let calls = 0;
  t.mock.method(fs, 'rmSync', (directory, ...args) => {
    const result = remove(directory, ...args);
    if (clone && directory === path.dirname(clone)) {
      fs.writeFileSync(path.join(f.root, 'custom'), 'PRIVATE drift at cleanup');
    }
    return result;
  });
  assert.throws(() => f.run((directory) => {
    calls++;
    clone = directory;
    return 42;
  }), { message: 'Unable to stage reviewed migration' });
  t.mock.restoreAll();
  assert.equal(calls, 1);
  assert.equal(fs.existsSync(path.dirname(clone)), false);
  assert.equal(fs.readFileSync(path.join(f.root, 'custom'), 'utf8'), 'PRIVATE drift at cleanup');
});

for (const multiple of [false, true]) {
  test(`retires ${multiple ? 'multiple' : 'one'} verified declared locks in isolation`, (t) => {
    const f = fixture(t, false, { multiple });
    const before = snapshot(f.root);
    const removals = JSON.parse(f.reviewed).plan.filter((row) => row.after === null);
    assert.deepEqual(removals.map(({ path }) => path), multiple
      ? ['.standards/base.SHA256SUMS', '.standards/ci-local.SHA256SUMS'] : ['.standards/base.SHA256SUMS']);
    let calls = 0;
    f.run((clone, base, candidate) => {
      calls++;
      const read = (args) => fixtureGit(args, { cwd: clone, encoding: 'utf8' });
      for (const row of removals) {
        assert.equal(read(['rev-parse', `${base}:${row.path}`]), row.before.oid);
        assert.throws(() => read(['show', `${candidate}:${row.path}`]));
      }
      assert.equal(read(['show', `${candidate}:custom`]), 'PRIVATE custom');
      assert.equal(read(['show', `${candidate}:.standards/ci-local/allowed_signers.org`]),
        f.args[5][1].bytes.toString().trimEnd());
      assert.deepEqual(planMigration(clone, candidate, captureInputs(clone, candidate), ...f.args).plan, []);
    });
    assert.equal(calls, 1);
    assert.deepEqual(snapshot(f.root), before);
  });
}

const invalidLegacy = {
  missing: (rows) => rows.splice(rows.findIndex((row) => row.path.endsWith('base.SHA256SUMS')), 1),
  malformed: (rows) => { rows.at(-1).bytes = Buffer.from('PRIVATE malformed'); },
  executable: (rows) => { rows.at(-1).mode = '100755'; },
  unexpected: (rows) => rows.push({ ...rows.at(-1), path: '.standards/foreign.SHA256SUMS' }),
  generated: (rows) => rows.push({ ...rows.at(-1), path: '.standards/generated.SHA256SUMS' }),
  nested: (rows) => rows.push({ ...rows.at(-1), path: '.standards/nested/base.SHA256SUMS' }),
  conflict: (rows) => {
    const manifest = rows.find((row) => row.path === '.standards.json');
    manifest.bytes = Buffer.from(JSON.stringify({ profiles: { base: '1.8.0', 'ci-local': '1.8.0' } }));
    rows.push({ ...rows.at(-1), path: '.standards/ci-local.SHA256SUMS' });
  },
  changed: (rows) => {
    const i = rows.findIndex((row) => row.path === '.standards/base/data');
    rows[i] = { ...rows[i], bytes: Buffer.from('changed') };
  },
  'missing-payload': (rows) => rows.splice(rows.findIndex((row) => row.path === '.standards/base/data'), 1),
  unclaimed: (rows) => rows.push({ path: '.standards/extra', bytes: Buffer.from('extra') }),
  'absent-manifest': (rows) => rows.splice(rows.findIndex((row) => row.path === '.standards.json'), 1),
  mapping: (rows) => {
    rows.find((row) => row.path === '.standards.json').bytes = Buffer.from(JSON.stringify({ profiles: { base: '1.0.0' } }));
  },
  'payload-deletion': (rows, sums, payload) => {
    const extra = { path: '.standards/ordinary', bytes: Buffer.from('ordinary') };
    rows.at(-1).bytes = sums([...payload, extra]);
    rows.push(extra);
  },
  'existing-lock-json': (rows, sums, payload) => {
    const extra = { path: '.standards/lock.json', bytes: Buffer.from('{}') };
    rows.at(-1).bytes = sums([...payload, extra]);
    rows.push(extra);
  },
};
for (const [name, edit] of Object.entries(invalidLegacy)) {
  test(`refuses legacy retirement with ${name} before inspection`, (t) => {
    const f = fixture(t, false, { edit, multiple: name === 'missing' });
    const before = snapshot(f.root);
    let calls = 0;
    rejected(() => f.run(() => { calls++; }));
    assert.equal(calls, 0);
    assert.deepEqual(snapshot(f.root), before);
    assert.equal(requireCleanBaseline(f.root, f.base), true);
  });
}

test('discards an index removal failure without inspecting or modifying the source', (t) => {
  const f = fixture(t, false, { multiple: true });
  const before = snapshot(f.root);
  const spawn = childProcess.spawnSync;
  let failures = 0;
  let calls = 0;
  t.mock.method(childProcess, 'spawnSync', (executable, args, options) => {
    if (args.includes('--force-remove')) {
      failures++;
      assert.ok(options.env.GIT_INDEX_FILE);
      assert.notEqual(options.cwd, f.root);
      return { status: 1, stdout: Buffer.alloc(0), stderr: Buffer.from('PRIVATE failure') };
    }
    return spawn(executable, args, options);
  });
  syncBuiltinESMExports();
  try { rejected(() => f.run(() => { calls++; })); }
  finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.equal(failures, 2);
  assert.equal(calls, 0);
  assert.deepEqual(snapshot(f.root), before);
  assert.deepEqual(fs.readdirSync(path.join(path.dirname(f.root), 'temp'))
    .filter((name) => /^(migration-clone-|index-candidate-)/.test(name)), []);
});
