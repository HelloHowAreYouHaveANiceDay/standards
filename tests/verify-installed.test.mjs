import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { verifyInstalled } from '../src/verify-installed.mjs';
import { verifyLock } from '../src/verify-lock.mjs';
import { planManifest } from '../src/plan-manifest.mjs';

function fixture(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-installed-'));
  try {
    const file = path.join(root, '.standards.json');
    const payload = path.join(root, '.standards', 'check.mjs');
    const lock = path.join(root, '.standards', 'lock.json');
    const marker = path.join(root, 'executed');
    const bytes = Buffer.from(`import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'ran');\n`);
    const manifest = { schema: 2, components: { base: { version: '2.0.0' } } };
    const catalog = { base: { default: '2.0.0', versions: { '2.0.0': {
      paths: ['.standards/check.mjs'], requires: {}, conflicts: [], options: { mode: ['standard', 'strict'] },
    } } } };
    const expected = {
      revision: 'a'.repeat(40), sha256: 'b'.repeat(64), checks: ['base'],
      files: [{ path: '.standards/check.mjs', type: 'file', sha256: createHash('sha256').update(bytes).digest('hex') }],
    };
    fs.mkdirSync(path.dirname(payload));
    fs.writeFileSync(payload, bytes);
    // Independent lock fixture includes the resolved default absent from explicit selection.
    fs.writeFileSync(lock, JSON.stringify({ schema: 2, revision: expected.revision, sha256: expected.sha256,
      components: { base: { version: '2.0.0', mode: 'standard' } }, checks: expected.checks, files: expected.files }) + '\n');
    fs.writeFileSync(file, planManifest(null, manifest, catalog).after.bytes);
    return run({ root, file, payload, lock, marker, manifest, catalog, expected,
      verify: () => verifyInstalled(root, manifest, catalog, expected) });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

function rejected(run) {
  let previous;
  for (let i = 0; i < 2; i++) assert.throws(run, (error) => {
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to verify installation');
    assert.equal(Object.hasOwn(error, 'cause'), false);
    assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
    assert.notEqual(error, previous);
    previous = error;
    return true;
  });
}

const unsupported = new Set(['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP', 'EINVAL']);

test('verifies twice without changing bytes or executing payload, ignoring unrelated root names', () => {
  fixture(({ root, file, lock, payload, marker, verify }) => {
    fs.writeFileSync(path.join(root, 'unrelated'), 'ignored');
    const files = [file, lock, payload];
    const before = files.map((name) => fs.readFileSync(name));
    assert.equal(verify(), true);
    assert.equal(verify(), true);
    assert.deepEqual(files.map((name) => fs.readFileSync(name)), before);
    assert.equal(fs.existsSync(marker), false);
  });
});

test('rejects changed explicit selection even when lock verification still passes', () => {
  fixture(({ root, file, manifest, catalog, expected, verify }) => {
    const changed = { schema: 2, components: { base: { version: '2.0.0', mode: 'standard' } } };
    fs.writeFileSync(file, planManifest(null, changed, catalog).after.bytes);
    assert.equal(verifyLock(root, manifest, catalog, expected), true);
    rejected(verify);
  });
});

for (const [name, change] of [
  ['appended whitespace', (f) => fs.appendFileSync(f.file, ' ')],
  ['missing final LF', (f) => fs.writeFileSync(f.file, fs.readFileSync(f.file).subarray(0, -1))],
  ['same-size noncanonical bytes', (f) => fs.writeFileSync(f.file, fs.readFileSync(f.file).toString().replace('base', 'Base'))],
  ['missing manifest', (f) => fs.unlinkSync(f.file)],
  ['directory manifest', (f) => { fs.unlinkSync(f.file); fs.mkdirSync(f.file); }],
  ['changed lock', (f) => fs.appendFileSync(f.lock, ' ')],
  ['changed payload', (f) => fs.appendFileSync(f.payload, ' ')],
]) test(`rejects ${name}`, () => fixture((f) => { change(f); rejected(f.verify); }));

for (const kind of ['symlink', 'hardlink']) test(`rejects ${kind} manifest`, (t) => {
  fixture(({ root, file, verify }) => {
    const target = path.join(root, 'manifest-target');
    fs.renameSync(file, target);
    try {
      if (kind === 'symlink') fs.symlinkSync(target, file);
      else fs.linkSync(target, file);
    } catch (error) {
      if (!unsupported.has(error.code)) throw error;
      t.skip(`${kind} creation unsupported: ${error.code}`);
      return;
    }
    rejected(verify);
  });
});

test('rejects case-only rename', () => {
  fixture(({ root, file, verify }) => {
    // Two-step rename also records the requested casing on case-insensitive filesystems.
    const temporary = path.join(root, 'temporary');
    fs.renameSync(file, temporary);
    fs.renameSync(temporary, path.join(root, '.STANDARDS.JSON'));
    assert.ok(fs.readdirSync(root).includes('.STANDARDS.JSON'));
    rejected(verify);
  });
});

test('rejects case collision', (t) => {
  fixture(({ root, verify }) => {
    try { fs.writeFileSync(path.join(root, '.STANDARDS.JSON'), 'collision', { flag: 'wx' }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      t.skip('Filesystem cannot represent distinct case-colliding manifest names');
      return;
    }
    rejected(verify);
  });
});

test('checks lock first and never reads an invalid manifest type or size', (t) => {
  for (const variant of ['lock', 'size', 'directory']) fixture(({ file, lock, verify }) => {
    if (variant === 'lock') fs.appendFileSync(lock, ' ');
    if (variant === 'size') fs.appendFileSync(file, ' ');
    if (variant === 'directory') { fs.unlinkSync(file); fs.mkdirSync(file); }
    const original = fs.readFileSync;
    try {
      t.mock.method(fs, 'readFileSync', (name, ...args) => {
        assert.notEqual(name, file, 'invalid installation must fail before reading manifest');
        return original(name, ...args);
      });
      rejected(verify);
    } finally { t.mock.restoreAll(); }
  });
});

test('sanitizes manifest read failures', (t) => {
  fixture(({ file, verify }) => {
    const original = fs.readFileSync;
    try {
      t.mock.method(fs, 'readFileSync', (name, ...args) => {
        if (name === file) throw new Error('SECRET read failure', { cause: new Error('SECRET') });
        return original(name, ...args);
      });
      rejected(verify);
    } finally { t.mock.restoreAll(); }
    assert.equal(verify(), true);
  });
});
