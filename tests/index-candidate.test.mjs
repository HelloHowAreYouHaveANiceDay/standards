import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync, mkdirSync,
  realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fixtureGit } from './legacy-fixture-git.mjs';
import { planBlobs } from '../src/plan-blobs.mjs';
import { indexCandidate } from '../src/index-candidate.mjs';

const entry = (path, bytes, mode = '100644') => ({ path, mode,
  bytes: Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes) });
const inventory = (before) => [...before.managed,
  ...(before.manifest === null ? [] : [before.manifest]), before.suite];
const temporaryIndexes = () => readdirSync(tmpdir()).filter((name) => name.startsWith('index-candidate-')).sort();

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'candidate-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' };
  const git = (args, input) => fixtureGit(['-c', 'core.hooksPath=/dev/null',
    '-c', 'commit.gpgSign=false', ...args], { cwd: root, env, input, encoding: 'utf8', maxBuffer: 1024 * 1024 });
  git(['init', '--quiet', '--object-format=sha1']);
  const before = {
    managed: [entry('.standards/update', 'old'), entry('.standards/mode', 'same'),
      entry('.standards/unchanged', 'captured')],
    manifest: entry('.standards.json', '{}\n'), suite: entry('ci/suites.json', '[]\n'),
  };
  const blob = (bytes) => git(['hash-object', '-w', '--no-filters', '--stdin'], bytes);
  const commitEntries = (entries) => {
    git(['read-tree', '--empty']);
    for (const row of entries) git(['update-index', '--add', '--cacheinfo', row.mode, blob(row.bytes), row.path]);
    return git(['commit-tree', git(['write-tree'])], 'baseline\n');
  };
  const commit = commitEntries([...inventory(before), entry('unrelated.txt', 'unrelated\n')]);
  git(['update-ref', 'HEAD', commit]);
  git(['read-tree', '--reset', '-u', commit]);
  const next = inventory(before).map((row) => row.path === '.standards/update' ? entry(row.path, 'new\0bytes') :
    row.path === '.standards/mode' ? entry(row.path, row.bytes, '100755') : row);
  next.push(entry('.standards/binary', Buffer.from([0, 255, 13, 10, 128])));
  return { root, env, git, before, commit, next, blob, commitEntries };
}
function redacted(fn) {
  let caught;
  assert.throws(fn, (error) => {
    caught = error;
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to index migration candidate');
    assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
    assert.equal(error.stack.includes('PRIVATE-marker'), false);
    return true;
  });
  return caught;
}

function snapshot(f) {
  const walk = (directory) => readdirSync(join(f.root, directory), { withFileTypes: true })
    .flatMap((item) => {
      const path = join(directory, item.name);
      return item.isDirectory() ? walk(path) : [[path, readFileSync(join(f.root, path))]];
    });
  return { head: readFileSync(join(f.root, '.git/HEAD')),
    index: readFileSync(join(f.root, '.git/index')),
    config: readFileSync(join(f.root, '.git/config')),
    refs: walk('.git/refs'), logs: walk('.git/logs'),
    files: readdirSync(f.root, { withFileTypes: true }).filter((item) => item.name !== '.git')
      .flatMap((item) => item.isDirectory() ? walk(item.name) : [[item.name, readFileSync(join(f.root, item.name))]]) };
}

test('exact binary add, update and mode change; deterministic parent and metadata; isolated writes', (t) => {
  const f = fixture(t);
  const plan = planBlobs(inventory(f.before), f.next);
  const inputs = structuredClone({ before: f.before, next: f.next, plan });
  writeFileSync(join(f.root, '.standards/update'), 'dirty working file');
  writeFileSync(join(f.root, 'untracked'), 'untracked');
  f.git(['update-index', '--cacheinfo', '100644', f.blob('staged dirt'), '.standards/update']);
  const initial = snapshot(f);
  const directories = temporaryIndexes();
  const inherited = join(f.root, 'inherited-index');
  writeFileSync(inherited, 'PRIVATE-marker invalid index');
  const oldIndex = process.env.GIT_INDEX_FILE;
  process.env.GIT_INDEX_FILE = inherited;
  let result;
  try {
    result = indexCandidate(f.root, f.commit, f.before, f.next, plan);
    assert.equal(indexCandidate(f.root, f.commit, f.before, f.next, plan), result);
  } finally {
    if (oldIndex === undefined) delete process.env.GIT_INDEX_FILE;
    else process.env.GIT_INDEX_FILE = oldIndex;
  }
  assert.equal(readFileSync(inherited, 'utf8'), 'PRIVATE-marker invalid index');
  rmSync(inherited);
  assert.match(result, /^[0-9a-f]{40}$/);
  assert.deepEqual(snapshot(f), initial);
  assert.deepEqual(temporaryIndexes(), directories);
  assert.deepEqual(structuredClone({ before: f.before, next: f.next, plan }), inputs);
  const raw = f.git(['cat-file', 'commit', result]);
  assert.equal(raw, `tree ${f.git(['rev-parse', result + '^{tree}'])}\nparent ${f.commit}\n` +
    'author Migration Fixture <fixture@example.invalid> 946684800 +0000\n' +
    'committer Migration Fixture <fixture@example.invalid> 946684800 +0000\n\nMigration candidate');
  for (const row of f.next) {
    const listing = f.git(['ls-tree', result, '--', row.path]);
    assert.equal(listing, `${row.mode} blob ${f.blob(row.bytes)}\t${row.path}`);
  }
  assert.equal(f.git(['show', result + ':unrelated.txt']), 'unrelated');
});

test('empty plans return the parent, without comparing unchanged captured rows', (t) => {
  const f = fixture(t);
  const before = { ...f.before, managed: [entry('.standards/update', 'different captured bytes')] };
  const initial = snapshot(f);
  assert.equal(indexCandidate(f.root, f.commit, before, inventory(before), []), f.commit);
  assert.deepEqual(snapshot(f), initial);
});

test('temporary parent must physically be outside the clone, including for empty plans', (t) => {
  const f = fixture(t);
  const outside = mkdtempSync(join(tmpdir(), 'candidate-temp-parent-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const root = realpathSync.native(f.root);
  const descendant = join(root, 'temp');
  mkdirSync(descendant);
  const alias = join(outside, 'clone-alias');
  symlinkSync(descendant, alias, 'dir');
  const sibling = root + '-temp';
  mkdirSync(sibling);
  t.after(() => rmSync(sibling, { recursive: true, force: true }));
  const initial = snapshot(f);
  const oldTmpdir = process.env.TMPDIR;
  try {
    for (const next of [f.next, inventory(f.before)]) {
      const plan = planBlobs(inventory(f.before), next);
      for (const temp of [root, descendant, alias]) {
        process.env.TMPDIR = temp;
        const entries = readdirSync(temp);
        redacted(() => indexCandidate(root, f.commit, f.before, next, plan));
        assert.deepEqual(readdirSync(temp), entries);
        assert.equal(readdirSync(temp).some((name) => name.startsWith('index-candidate-')), false);
        assert.deepEqual(snapshot(f), initial);
      }
      process.env.TMPDIR = sibling;
      const result = indexCandidate(root, f.commit, f.before, next, plan);
      assert.match(result, /^[0-9a-f]{40}$/);
      if (plan.length === 0) assert.equal(result, f.commit);
      assert.equal(readdirSync(sibling).some((name) => name.startsWith('index-candidate-')), false);
      assert.deepEqual(snapshot(f), initial);
    }
  } finally {
    if (oldTmpdir === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = oldTmpdir;
  }
});

test('null manifest can be added and suite can be updated', (t) => {
  const f = fixture(t);
  const before = { ...f.before, manifest: null };
  const commit = f.commitEntries(inventory(before));
  const next = [...before.managed, entry('.standards.json', '{}'), entry('ci/suites.json', '[1]')];
  const result = indexCandidate(f.root, commit, before, next, planBlobs(inventory(before), next));
  assert.equal(f.git(['show', result + ':.standards.json']), '{}');
  assert.equal(f.git(['show', result + ':ci/suites.json']), '[1]');
});

test('deletions, foreign paths in either inventory, and any altered plan are refused', (t) => {
  const f = fixture(t);
  const old = inventory(f.before);
  const check = (before, next, plan = planBlobs(inventory(before), next)) =>
    redacted(() => indexCandidate(f.root, f.commit, before, next, plan));
  check(f.before, old.slice(1));
  for (const path of ['foreign', '.standards', '.Standards/a', 'CI/suites.json', '.standards-other/a']) {
    const base = { ...f.before, managed: [] };
    check(base, [...inventory(base), entry(path, 'x')]);
    const before = { ...base, managed: [entry(path, 'x')] };
    check(before, inventory(before));
  }
  const plan = planBlobs(old, f.next);
  for (const altered of [[], [...plan].reverse(), [...plan, plan[0]],
    plan.map((row, i) => i ? row : { ...row, extra: true }),
    plan.map((row, i) => i ? row : { ...row, after: { ...row.after, oid: 'a'.repeat(40) } }),
    Object.assign([...plan], { extra: true })]) check(f.before, f.next, altered);
  check(f.before, [...old, entry('.standards/../escape', 'x')], []);
});

test('wrong actual blob or mode and already-existing adds fail scope checking and clean index', (t) => {
  const f = fixture(t);
  const plan = planBlobs(inventory(f.before), f.next);
  const initial = snapshot(f);
  const directories = temporaryIndexes();
  for (const entries of [
    inventory(f.before).map((row) => row.path === '.standards/update' ? entry(row.path, 'wrong blob') : row),
    inventory(f.before).map((row) => row.path === '.standards/update' ? entry(row.path, row.bytes, '100755') : row),
    [...inventory(f.before), entry('.standards/binary', 'already exists')],
    [...inventory(f.before), f.next.find((row) => row.path === '.standards/binary')],
  ]) {
    const commit = f.commitEntries(entries);
    redacted(() => indexCandidate(f.root, commit, f.before, f.next, plan));
    assert.deepEqual(temporaryIndexes(), directories);
  }
  // The fixture builder uses the real index; candidate failures must preserve it.
  const afterFixture = snapshot(f);
  redacted(() => indexCandidate(f.root, f.commit, f.before, f.next, []));
  assert.deepEqual(snapshot(f), afterFixture);
  assert.deepEqual(afterFixture.files, initial.files);
});

test('invalid commits and noncommit objects produce fresh, data-free errors', (t) => {
  const f = fixture(t);
  const plan = planBlobs(inventory(f.before), f.next);
  for (const commit of ['HEAD', f.commit.slice(0, 12), f.commit.toUpperCase(), f.commit + '\n',
    '0'.repeat(40), f.blob('PRIVATE-marker'), f.git(['rev-parse', f.commit + '^{tree}']), null]) {
    const directories = temporaryIndexes();
    redacted(() => indexCandidate(f.root, commit, f.before, f.next, plan));
    assert.deepEqual(temporaryIndexes(), directories);
  }
  const fail = () => indexCandidate(f.root, 'PRIVATE-marker', f.before, f.next, plan);
  assert.notEqual(redacted(fail), redacted(fail));
});

test('cleanup failures override success and scope failure with a fresh redacted error', (t) => {
  const f = fixture(t);
  // Isolate builtin fault injection from the test runner and the other fixtures.
  const script = `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import assert from 'node:assert/strict';
    import { indexCandidate } from ${JSON.stringify(new URL('../src/index-candidate.mjs', import.meta.url).href)};
    import { planBlobs } from ${JSON.stringify(new URL('../src/plan-blobs.mjs', import.meta.url).href)};
    const remove = fs.rmSync;
    const directories = [];
    fs.rmSync = (path) => { directories.push(path); throw new Error('PRIVATE-marker'); };
    syncBuiltinESMExports();
    const root = ${JSON.stringify(f.root)};
    const commit = ${JSON.stringify(f.commit)};
    const row = (path, bytes) => ({ path, mode: '100644', bytes: Buffer.from(bytes) });
    const before = { managed: [], manifest: null, suite: row('ci/suites.json', '[]\\n') };
    const next = [before.suite];
    const failures = [];
    try {
      for (const changed of [false, true]) {
        const after = changed ? [row('ci/suites.json', 'changed')] : next;
        const captured = changed ? { ...before, suite: row('ci/suites.json', 'wrong baseline') } : before;
        assert.throws(() => indexCandidate(root, commit, captured, after,
          planBlobs([captured.suite], after)), (error) => {
            failures.push(error);
            assert.equal(error.message, 'Unable to index migration candidate');
            assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
            assert.equal(error.stack.includes('PRIVATE-marker'), false);
            return true;
          });
      }
      assert.equal(directories.length, 2);
      assert.notEqual(failures[0], failures[1]);
    } finally {
      for (const path of directories) remove(path, { recursive: true, force: true });
    }
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script],
    { env: f.env, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
});

test('Git failures and invalid blob replies are redacted and clean the alternate index', (t) => {
  const f = fixture(t);
  const initial = snapshot(f);
  const directories = temporaryIndexes();
  const script = `
    import childProcess from 'node:child_process';
    import { existsSync } from 'node:fs';
    import { dirname, isAbsolute, relative } from 'node:path';
    import { syncBuiltinESMExports } from 'node:module';
    import assert from 'node:assert/strict';
    import { indexCandidate } from ${JSON.stringify(new URL('../src/index-candidate.mjs', import.meta.url).href)};
    import { planBlobs } from ${JSON.stringify(new URL('../src/plan-blobs.mjs', import.meta.url).href)};
    const root = ${JSON.stringify(f.root)};
    const commit = ${JSON.stringify(f.commit)};
    const row = (bytes) => ({ path: 'ci/suites.json', mode: '100644', bytes: Buffer.from(bytes) });
    const before = { managed: [], manifest: null, suite: row('[]\\n') };
    const next = [row('changed\\0bytes')];
    const plan = planBlobs([before.suite], next);
    const spawn = childProcess.spawnSync;
    process.env.GIT_INDEX_FILE = root + '/PRIVATE-marker';
    process.env.GIT_CONFIG_COUNT = '1';
    process.env.GIT_CONFIG_KEY_0 = 'PRIVATE-marker';
    process.env.GIT_CONFIG_VALUE_0 = 'PRIVATE-marker';
    const cases = [
      ...['read-tree', 'hash-object', 'update-index', 'write-tree', 'commit-tree']
        .map((command) => [command, 'exit']),
      ['hash-object', 'error'], ['hash-object', 'signal'],
      ['hash-object', 'wrong-oid'], ['hash-object', 'malformed'],
      ['hash-object', 'high-bit'], ['hash-object', 'large-stdout'],
      ['hash-object', 'large-stderr'],
    ];
    const errors = new Set();
    for (const [command, failure] of cases) {
      let directory;
      let injected = false;
      childProcess.spawnSync = (executable, args, options) => {
        assert.equal(executable, 'git');
        assert.deepEqual(args.slice(0, 4), ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false']);
        assert.equal(options.cwd, root);
        assert.equal(options.timeout, 30000);
        assert.equal(options.maxBuffer, 16 * 1024 * 1024);
        assert.equal(options.stdio, 'pipe');
        assert.equal(options.env.GIT_CONFIG_NOSYSTEM, '1');
        assert.equal(options.env.GIT_CONFIG_GLOBAL, '/dev/null');
        assert.equal(options.env.GIT_NO_REPLACE_OBJECTS, '1');
        assert.equal(options.env.GIT_TERMINAL_PROMPT, '0');
        assert.equal(options.env.GIT_CONFIG_COUNT, undefined);
        assert.equal(options.env.GIT_CONFIG_KEY_0, undefined);
        assert.equal(options.env.GIT_CONFIG_VALUE_0, undefined);
        if (options.env.GIT_INDEX_FILE) {
          directory = dirname(options.env.GIT_INDEX_FILE);
          assert.ok(isAbsolute(directory));
          assert.ok(relative(root, directory).startsWith('..'));
          assert.notEqual(options.env.GIT_INDEX_FILE, process.env.GIT_INDEX_FILE);
        }
        if (args[4] !== command) return spawn(executable, args, options);
        injected = true;
        if (command === 'hash-object') {
          assert.deepEqual(args.slice(4), ['hash-object', '-w', '--no-filters', '--stdin']);
          assert.deepEqual(options.input, next[0].bytes);
        }
        const reply = { status: 0, signal: null, stdout: Buffer.from('0'.repeat(40) + '\\n'),
          stderr: Buffer.from('PRIVATE-marker') };
        if (failure === 'exit') reply.status = 1;
        if (failure === 'error') reply.error = new Error('PRIVATE-marker');
        if (failure === 'signal') reply.signal = 'SIGKILL';
        if (failure === 'malformed') reply.stdout = Buffer.from('PRIVATE-marker\\n');
        if (failure === 'high-bit') reply.stdout = Buffer.from([...Buffer.from(plan[0].after.oid)]
          .map((byte) => byte | 128).concat(10));
        if (failure === 'large-stdout') reply.stdout = Buffer.alloc(options.maxBuffer + 1);
        if (failure === 'large-stderr') reply.stderr = Buffer.alloc(options.maxBuffer + 1);
        return reply;
      };
      syncBuiltinESMExports();
      assert.throws(() => indexCandidate(root, commit, before, next, plan), (error) => {
        assert.equal(Object.getPrototypeOf(error), Error.prototype);
        assert.equal(error.message, 'Unable to index migration candidate');
        assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
        assert.equal(error.stack.includes('PRIVATE-marker'), false);
        assert.equal(errors.has(error), false);
        errors.add(error);
        return true;
      });
      assert.equal(injected, true);
      assert.ok(directory);
      assert.equal(existsSync(directory), false);
    }
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script],
    { env: f.env, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  assert.deepEqual(temporaryIndexes(), directories);
  assert.deepEqual(snapshot(f), initial);
});

test('caller permission flags and lists never authorize deletions', (t) => {
  const f = fixture(t);
  const next = inventory(f.before).slice(1);
  const plan = planBlobs(inventory(f.before), next);
  const before = snapshot(f);
  for (const permission of [true, { allowDeletions: true }, plan, ['.standards/update']]) {
    redacted(() => indexCandidate(f.root, f.commit, f.before, next, plan, permission));
  }
  assert.deepEqual(snapshot(f), before);
});
