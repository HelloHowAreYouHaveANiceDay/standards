import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { withDisposableClone } from '../src/disposable-clone.mjs';

function git(root, args, input) {
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
  return execFileSync('git', ['-c', 'core.hooksPath=' + os.devNull,
    '-c', 'commit.gpgSign=false', ...args], {
    cwd: root, env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull,
      GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.test',
      GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.test' },
    input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 30_000, maxBuffer: 16 * 1024 * 1024,
  }).trim();
}
function fixture(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'clone-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  git(root, ['init', '--template=', '--object-format=sha1']);
  fs.writeFileSync(path.join(root, 'tracked'), 'original\n');
  git(root, ['add', 'tracked']);
  git(root, ['commit', '-m', 'fixture']);
  return { root, commit: git(root, ['rev-parse', '--verify', 'HEAD']) };
}
function snapshot(root, prefix = '') {
  return fs.readdirSync(path.join(root, prefix)).sort().flatMap(name => {
    const relative = path.join(prefix, name);
    const stat = fs.lstatSync(path.join(root, relative));
    return stat.isDirectory() ? [[relative, 'directory'], ...snapshot(root, relative)]
      : [[relative, stat.mode, fs.readFileSync(path.join(root, relative)).toString('hex')]];
  });
}
function rejected(run) {
  let previous;
  for (let i = 0; i < 2; i++) assert.throws(run, error => {
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to prepare migration clone');
    assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
    assert.notEqual(error, previous);
    previous = error;
    return true;
  });
}

test('isolates objects, leaves checkout empty, preserves source and cleans after success', t => {
  const { root, commit } = fixture(t);
  const before = snapshot(root);
  const result = Object.freeze({ inspected: true });
  let clone;
  let calls = 0;
  let blob;
  assert.equal(withDisposableClone(root, commit, (candidate, head) => {
    calls++;
    clone = candidate;
    assert.equal(fs.realpathSync.native(candidate), candidate);
    const relative = path.relative(root, candidate);
    assert.ok(path.isAbsolute(relative) || relative === '..'
      || relative.startsWith(`..${path.sep}`));
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(path.dirname(candidate)).mode & 0o777, 0o700);
    }
    assert.equal(head, commit);
    assert.equal(git(candidate, ['rev-parse', '--verify', 'HEAD']), commit);
    assert.deepEqual(fs.readdirSync(candidate), ['.git']);
    assert.equal(fs.existsSync(path.join(candidate, '.git', 'index')), false);
    assert.equal(fs.existsSync(path.join(candidate, '.git', 'objects/info/alternates')), false);
    assert.equal(fs.lstatSync(path.join(candidate, '.git')).isDirectory(), true);
    const object = path.join('.git', 'objects', commit.slice(0, 2), commit.slice(2));
    // Source loose objects must not be shared, whether clone uses loose or packed storage.
    if (fs.existsSync(path.join(candidate, object))) {
      assert.notEqual(fs.statSync(path.join(candidate, object)).ino,
        fs.statSync(path.join(root, object)).ino);
    }
    blob = git(candidate, ['hash-object', '-w', '--stdin'], 'clone-only blob\n');
    fs.writeFileSync(path.join(candidate, 'candidate-only'), 'work');
    fs.symlinkSync(root, path.join(candidate, 'source-link'), 'dir');
    return result;
  }), result);
  assert.equal(calls, 1);
  assert.equal(fs.existsSync(path.dirname(clone)), false);
  assert.throws(() => git(root, ['cat-file', '-t', blob]));
  assert.deepEqual(snapshot(root), before);
});

test('cleans callback failures and redacts fresh errors', t => {
  const { root, commit } = fixture(t);
  const before = snapshot(root);
  const clones = [];
  rejected(() => withDisposableClone(root, commit, clone => {
    clones.push(clone);
    throw new Error('SECRET callback data');
  }));
  for (const clone of clones) assert.equal(fs.existsSync(path.dirname(clone)), false);
  assert.deepEqual(snapshot(root), before);
});

test('returns inert synchronous values unchanged after removing the owned subtree', t => {
  const { root, commit } = fixture(t);
  for (const value of [undefined, null, false, 0, 'result', Object.freeze({ then: 42 })]) {
    let owned;
    assert.equal(withDisposableClone(root, commit, clone => {
      owned = path.dirname(clone);
      // The whole private container belongs to this invocation, including siblings.
      fs.writeFileSync(path.join(owned, 'inspection-note'), 'temporary');
      return value;
    }), value);
    assert.equal(fs.existsSync(owned), false);
    assert.equal(fs.existsSync(root), true);
  }
});

test('rejects asynchronous results and throwing then accessors with cleanup', t => {
  const { root, commit } = fixture(t);
  const before = snapshot(root);
  for (const value of [Promise.resolve(42), { then() {} },
    { get then() { throw new Error('SECRET accessor'); } }]) {
    const clones = [];
    rejected(() => withDisposableClone(root, commit, clone => {
      clones.push(clone);
      return value;
    }));
    for (const clone of clones) assert.equal(fs.existsSync(path.dirname(clone)), false);
  }
  assert.deepEqual(snapshot(root), before);
});

test('rejects a valid non-HEAD commit before allocating staging storage', t => {
  const { root, commit } = fixture(t);
  fs.writeFileSync(path.join(root, 'tracked'), 'next revision\n');
  git(root, ['add', 'tracked']);
  git(root, ['commit', '-m', 'next']);
  const before = snapshot(root);
  let creations = 0;
  t.mock.method(fs, 'mkdtempSync', () => { creations++; throw new Error('SECRET'); });
  rejected(() => withDisposableClone(root, commit, () => assert.fail()));
  assert.equal(creations, 0);
  assert.deepEqual(snapshot(root), before);
});

test('rejects invalid inputs before creation or callback', t => {
  const { root, commit } = fixture(t);
  let creations = 0;
  t.mock.method(fs, 'mkdtempSync', () => { creations++; throw new Error('SECRET'); });
  const inspect = () => assert.fail('callback must not run');
  for (const value of ['', 'HEAD', commit.toUpperCase(), 'a'.repeat(40), commit + '\n', null]) {
    rejected(() => withDisposableClone(root, value, inspect));
  }
  for (const value of [null, {}, '.', root + '/', root + '/.', path.join(root, 'tracked'),
    path.join(root, 'missing')]) rejected(() => withDisposableClone(value, commit, inspect));
  rejected(() => withDisposableClone(root, commit, null));
  assert.equal(creations, 0);
});

test('rejects root and .git symlinks and .git files', t => {
  const { root, commit } = fixture(t);
  const alias = path.join(root, 'alias');
  fs.symlinkSync(root, alias, 'dir');
  rejected(() => withDisposableClone(alias, commit, () => assert.fail()));
  fs.unlinkSync(alias);
  fs.renameSync(path.join(root, '.git'), path.join(root, 'storage'));
  fs.symlinkSync(path.join(root, 'storage'), path.join(root, '.git'), 'dir');
  rejected(() => withDisposableClone(root, commit, () => assert.fail()));
  fs.unlinkSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, '.git'), 'gitdir: storage\n');
  rejected(() => withDisposableClone(root, commit, () => assert.fail()));
});

test('rejects temp equal to or inside source before creation', t => {
  const { root, commit } = fixture(t);
  fs.mkdirSync(path.join(root, 'temp'));
  let creations = 0;
  t.mock.method(fs, 'mkdtempSync', () => { creations++; throw new Error(); });
  let temp = root;
  t.mock.method(os, 'tmpdir', () => temp);
  for (const value of [root, path.join(root, 'temp')]) {
    temp = value;
    rejected(() => withDisposableClone(root, commit, () => assert.fail()));
  }
  assert.equal(creations, 0);
});

test('ignores inherited Git repository and configuration overrides', t => {
  const { root, commit } = fixture(t);
  const before = snapshot(root);
  const overrides = { GIT_DIR: '/SECRET/missing', GIT_WORK_TREE: '/SECRET/missing',
    GIT_OBJECT_DIRECTORY: '/SECRET/objects', GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'protocol.file.allow', GIT_CONFIG_VALUE_0: 'never' };
  const saved = { ...process.env };
  try {
    Object.assign(process.env, overrides);
    assert.equal(withDisposableClone(root, commit, () => 42), 42);
  } finally {
    for (const name of Object.keys(overrides)) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
  assert.deepEqual(snapshot(root), before);
});

test('cleans and redacts clone errors', t => {
  const { root, commit } = fixture(t);
  let owned;
  const create = fs.mkdtempSync;
  t.mock.method(fs, 'mkdtempSync', (...args) => {
    owned = create(...args);
    fs.writeFileSync(path.join(owned, 'clone'), 'blocks clone: SECRET');
    return owned;
  });
  rejected(() => withDisposableClone(root, commit, () => assert.fail()));
  assert.equal(fs.existsSync(owned), false);
});
