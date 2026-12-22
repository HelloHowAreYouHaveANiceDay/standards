import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stagePayload } from '../src/stage-payload.mjs';
import { assemblePayload } from '../src/assemble-payload.mjs';
import { verifyLock } from '../src/verify-lock.mjs';

function fixture(names = ['.standards/A/x.bin', '.standards/A/deep/empty']) {
  const payload = names.map((path, i) => ({ path, bytes: i ? Buffer.alloc(0) : Buffer.from([0, 255, 128, 10]) }));
  const manifest = { schema: 2, components: { base: { version: '2.0.0' } } };
  const catalog = { base: { default: '2.0.0', versions: { '2.0.0': {
    paths: names, requires: {}, options: {}, conflicts: [],
  } } } };
  const expected = {
    revision: 'a'.repeat(40), sha256: 'b'.repeat(64), checks: ['base'],
    files: payload.map(({ path, bytes }) => ({ path, type: 'file',
      sha256: createHash('sha256').update(bytes).digest('hex') })),
  };
  return [manifest, catalog, expected, payload];
}
function scratch(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'stage-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
function rejected(run) {
  let previous;
  for (let i = 0; i < 2; i++) assert.throws(run, (error) => {
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to stage payload');
    assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
    assert.notEqual(error, previous);
    previous = error;
    return true;
  });
}
function tree(root, relative = '') {
  return fs.readdirSync(path.join(root, relative)).flatMap((name) => {
    const entry = relative ? `${relative}/${name}` : name;
    return fs.statSync(path.join(root, entry)).isDirectory() ? [entry, ...tree(root, entry)] : [entry];
  }).sort();
}

test('stages exact binary, empty and lock bytes independently with private permissions', (t) => {
  const parent = scratch(t);
  fs.writeFileSync(path.join(parent, 'sibling'), 'untouched');
  const inputs = fixture();
  const before = structuredClone(inputs);
  const first = stagePayload(parent, ...inputs);
  const second = stagePayload(parent, ...inputs);
  assert.notEqual(first, second);
  const assembled = assemblePayload(...inputs);
  for (const child of [first, second]) {
    assert.equal(path.dirname(child), parent);
    assert.ok(path.isAbsolute(child));
    assert.deepEqual(tree(child), ['.standards', '.standards/A', '.standards/A/deep',
      '.standards/A/deep/empty', '.standards/A/x.bin', '.standards/lock.json']);
    for (const { path: name, bytes } of assembled) assert.deepEqual(fs.readFileSync(path.join(child, name)), bytes);
    assert.equal(verifyLock(child, ...inputs.slice(0, 3)), true);
    if (process.platform !== 'win32') {
      for (const name of ['', ...tree(child)]) {
        const stat = fs.statSync(path.join(child, name));
        assert.equal((stat.mode & 0o7777) & ~(stat.isDirectory() ? 0o700 : 0o600), 0);
      }
    }
  }
  assert.deepEqual(structuredClone(inputs), before);
  fs.rmSync(first, { recursive: true });
  assert.equal(verifyLock(second, ...inputs.slice(0, 3)), true);
  assert.equal(fs.readFileSync(path.join(parent, 'sibling'), 'utf8'), 'untouched');
});

test('refuses invalid and noncanonical parents without creating anything', (t) => {
  const parent = scratch(t);
  const file = path.join(parent, 'file');
  fs.writeFileSync(file, 'keep');
  for (const value of [undefined, null, 1, {}, new String(parent), Buffer.from(parent),
    '.', '', file, path.join(parent, 'missing'), `${parent}/`, `${parent}/.`, `${parent}/x/..`]) {
    rejected(() => stagePayload(value, ...fixture()));
  }
  assert.deepEqual(fs.readdirSync(parent), ['file']);
});

test('refuses symlink parent aliases', (t) => {
  const parent = scratch(t);
  const alias = path.join(parent, 'alias');
  const target = path.join(parent, 'target');
  fs.mkdirSync(target);
  try { fs.symlinkSync(target, alias, 'dir'); } catch (error) {
    if (['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) {
      t.skip(`symlinks unavailable: ${error.code}`);
      return;
    }
    throw error;
  }
  rejected(() => stagePayload(alias, ...fixture()));
  assert.deepEqual(fs.readdirSync(target), []);
});

test('preflights invalid payloads, reserved segments and directory spelling before mkdtemp', (t) => {
  const parent = scratch(t);
  const cases = [fixture(['.standards/A/x', '.standards/a/y']),
    fixture(['.standards/A/Deep/x', '.standards/A/deep/y'])];
  for (const segment of ['.git', '.GiT', 'CON', 'prn.txt', 'AuX', 'nul.bin',
    ...Array.from({ length: 9 }, (_, i) => `CoM${i + 1}.txt`),
    ...Array.from({ length: 9 }, (_, i) => `lPt${i + 1}`)]) {
    cases.push(fixture([`.standards/${segment}/x`]), fixture([`.standards/deep/${segment}`]));
  }
  for (const name of ['../escape', '.standards/../escape', '.standards/lock.json']) cases.push(fixture([name]));
  const badBytes = fixture();
  badBytes[3][0].bytes = Buffer.from('wrong');
  cases.push(badBytes, [null, ...fixture().slice(1)], [...fixture().slice(0, 3), null]);
  let creations = 0;
  t.mock.method(fs, 'mkdtempSync', () => { creations++; throw new Error('unexpected creation'); });
  for (const inputs of cases) rejected(() => stagePayload(parent, ...inputs));
  assert.equal(creations, 0);
  assert.deepEqual(fs.readdirSync(parent), []);
});

test('accepts consistent shared prefixes and nonreserved device-like stems', (t) => {
  const parent = scratch(t);
  const inputs = fixture(['.standards/COM10/x', '.standards/COM10/y', '.standards/NULish/LPT0']);
  assert.equal(verifyLock(stagePayload(parent, ...inputs), ...inputs.slice(0, 3)), true);
});

for (const failure of ['write', 'read', 'corrupt', 'cleanup']) {
  test(`cleans only its child and redacts ${failure} failure`, (t) => {
    const parent = scratch(t);
    const sibling = stagePayload(parent, ...fixture());
    const siblingBefore = tree(sibling);
    const inputs = fixture();
    const before = structuredClone(inputs);
    const write = fs.writeFileSync;
    const read = fs.readFileSync;
    const rm = fs.rmSync;
    const removed = [];
    const scope = t.mock;
    scope.method(fs, 'rmSync', (target, options) => {
      removed.push(target);
      if (failure === 'cleanup') throw new Error('SECRET cleanup');
      return rm(target, options);
    });
    if (failure === 'read') {
      scope.method(fs, 'readFileSync', (...args) => {
        if (String(args[0]).startsWith(parent + path.sep)) throw new Error('SECRET read');
        return read(...args);
      });
    } else {
      scope.method(fs, 'writeFileSync', (target, bytes, options) => {
        assert.equal(options.flag, 'wx');
        assert.equal(options.mode, 0o600);
        if (failure === 'corrupt') return write(target, Buffer.from('corrupted'), options);
        if (path.basename(target) === 'x.bin') throw new Error('SECRET write');
        return write(target, bytes, options);
      });
    }
    try {
      rejected(() => stagePayload(parent, ...inputs));
    } finally {
      scope.restoreAll();
    }
    assert.equal(removed.length, 2);
    assert.notEqual(removed[0], removed[1]);
    for (const child of removed) {
      assert.equal(path.dirname(child), parent);
      assert.notEqual(child, sibling);
      assert.equal(fs.existsSync(child), failure === 'cleanup');
    }
    assert.deepEqual(tree(sibling), siblingBefore);
    assert.equal(verifyLock(sibling, ...inputs.slice(0, 3)), true);
    assert.deepEqual(structuredClone(inputs), before);
    if (failure !== 'cleanup') assert.deepEqual(fs.readdirSync(parent), [path.basename(sibling)]);
  });
}
