import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { verifyLock } from '../src/verify-lock.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const clone = (value) => JSON.parse(JSON.stringify(value));
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function fixture(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-lock-'));
  try {
    const managed = (name) => path.join(root, '.standards', name);
    const marker = path.join(root, 'executed');
    const payloads = {
      'Z.bin': Buffer.from([0, 255, 128, 13, 10]),
      'a.mjs': Buffer.from(`import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'ran');`),
      'prerequisite.txt': Buffer.from('independent prerequisite\n'),
    };
    fs.mkdirSync(managed(''));
    for (const [name, bytes] of Object.entries(payloads)) fs.writeFileSync(managed(name), bytes);
    const release = (paths, requires = {}, options = {}) => ({ paths, requires, options, conflicts: [] });
    const catalog = {
      base: { default: '2.0.0', versions: { '2.0.0': release(['.standards/Z.bin']) } },
      app: { default: '2.0.0', versions: { '2.0.0': release(['.standards/a.mjs'], { prerequisite: ['2.0.0'] }, { mode: ['standard', 'strict'] }) } },
      prerequisite: { default: '2.0.0', versions: { '2.0.0': release(['.standards/prerequisite.txt']) } },
    };
    const manifest = { components: { base: { version: '2.0.0' }, app: { version: '2.0.0' } }, schema: 2 };
    const files = Object.entries(payloads).map(([name, bytes]) => ({ path: `.standards/${name}`, type: 'file', sha256: hash(bytes) }));
    const expected = { files: files.toReversed().map(({ path, type, sha256 }) => ({ sha256, type, path })), checks: ['base', 'check-app'], sha256: 'b'.repeat(64), revision: 'a'.repeat(40) };
    // Construct the positive lock independently of the resolver and verifier.
    const lock = {
      schema: 2, revision: 'a'.repeat(40), sha256: 'b'.repeat(64),
      components: {
        app: { version: '2.0.0', mode: 'standard' }, base: { version: '2.0.0' },
        prerequisite: { version: '2.0.0' },
      },
      checks: ['base', 'check-app'], files,
    };
    const write = (value = lock) => fs.writeFileSync(managed('lock.json'), JSON.stringify(value) + '\n');
    write();
    return run({ root, managed, marker, catalog, manifest, expected, lock, write,
      verify: (wanted = expected, selection = manifest) => verifyLock(root, selection, catalog, wanted) });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
function rejected(run) {
  let previous;
  for (let i = 0; i < 2; i++) assert.throws(run, (error) => {
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to verify lock');
    assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
    assert.notEqual(error, previous);
    previous = error;
    return true;
  });
}

test('accepts independent canonical fixture with closure, defaults and reversed frozen expectations', () => {
  fixture(({ root, catalog, manifest, expected, verify, marker }) => {
    const inputs = freeze([manifest, catalog, expected]);
    const before = JSON.stringify(inputs);
    assert.equal(verify(), true);
    assert.equal(verifyLock(root, ...inputs), true);
    assert.equal(JSON.stringify(inputs), before);
    assert.equal(fs.existsSync(marker), false);
  });
});

test('requires exact expected shape, full lowercase identifiers and strictly sorted ASCII checks', () => {
  fixture(({ expected, verify }) => {
    const missing = clone(expected);
    delete missing.files;
    const variants = [undefined, null, [], {}, missing, { ...expected, extra: true }];
    for (const key of ['revision', 'sha256']) {
      for (const value of [null, 1, '', expected[key].slice(1), expected[key] + 'a', expected[key].toUpperCase(), expected[key] + '\n', expected[key] + ' ', 'g'.repeat(expected[key].length)]) {
        variants.push({ ...expected, [key]: value });
      }
    }
    for (const checks of [null, {}, [], ['base', 'base'], ['z', 'a'], ['Base'], ['é'], ['a_b'], ['1a'], ['a\n'], ['a '], [1]]) variants.push({ ...expected, checks });
    for (const files of [null, {}, [], [...expected.files, expected.files[0]], [{ ...expected.files[0], extra: true }], expected.files.map((file) => ({ ...file, sha256: 'A'.repeat(64) }))]) variants.push({ ...expected, files });
    for (const variant of variants) rejected(() => verify(variant === undefined ? null : variant));
    rejected(() => verifyLock('/unused', {}, {}, undefined));
  });
});

test('rejects every noncanonical lock metadata and file representation', () => {
  fixture(({ lock, write, verify, managed }) => {
    const variants = [];
    for (const key of Object.keys(lock)) {
      const missing = clone(lock);
      delete missing[key];
      variants.push(missing);
    }
    variants.push({ ...lock, added: [] }, { ...lock, paths: {} }, { ...lock, schema: 1 },
      { ...lock, revision: 'c'.repeat(40) }, { ...lock, sha256: 'd'.repeat(64) },
      { ...lock, checks: ['base'] }, { ...lock, checks: ['base', 'other'] },
      { ...lock, components: { base: lock.components.base, app: lock.components.app } },
      { ...lock, components: Object.fromEntries(Object.entries(lock.components).reverse()) },
      { ...lock, components: { ...lock.components, app: { mode: 'standard', version: '2.0.0' } } },
      { ...lock, components: { ...lock.components, app: { version: '2.0.0', mode: 'strict' } } },
      { ...lock, files: lock.files.slice(1) }, { ...lock, files: [...lock.files, { path: '.standards/extra', type: 'file', sha256: 'e'.repeat(64) }] },
      { ...lock, files: lock.files.toReversed() },
      { ...lock, files: lock.files.map(({ path, type, sha256 }) => ({ sha256, type, path })) },
      Object.fromEntries(Object.entries(lock).reverse()));
    for (const variant of variants) { write(variant); rejected(verify); }
    const canonical = JSON.stringify(lock) + '\n';
    for (const raw of [canonical.trimEnd(), canonical + '\n', canonical.replace(/\n$/, '\r\n'), '\ufeff' + canonical,
      JSON.stringify(lock, null, 2) + '\n', canonical.replace('"schema":2', '"schema":2,"schema":2'),
      canonical.replace('"base"', '"b\\u0061se"'), 'not JSON', Buffer.concat([Buffer.from(canonical), Buffer.from([0xff])]),
      Buffer.from(canonical, 'utf16le')]) {
      fs.writeFileSync(managed('lock.json'), raw);
      rejected(verify);
    }
  });
});

test('independent expectations reject changed payload even with matching rewritten local lock', () => {
  fixture(({ managed, lock, write, verify, marker }) => {
    fs.writeFileSync(managed('a.mjs'), 'SECRET changed payload');
    rejected(verify);
    lock.files.find((file) => file.path === '.standards/a.mjs').sha256 = hash('SECRET changed payload');
    write();
    rejected(verify);
    assert.equal(fs.existsSync(marker), false);
  });
});

test('rejects extra and missing installed files, missing lock and invalid manifest', () => {
  fixture(({ managed, verify, manifest }) => {
    rejected(() => verify(undefined, { ...manifest, schema: 1 }));
    fs.writeFileSync(managed('extra'), 'extra');
    rejected(verify);
    fs.unlinkSync(managed('extra'));
    fs.unlinkSync(managed('Z.bin'));
    rejected(verify);
  });
  fixture(({ managed, verify }) => { fs.unlinkSync(managed('lock.json')); rejected(verify); });
});

test('rejects symlink lock', (t) => {
  fixture(({ managed, root, verify }) => {
    const target = path.join(root, 'lock-target');
    fs.renameSync(managed('lock.json'), target);
    try { fs.symlinkSync(target, managed('lock.json')); } catch (error) {
      if (!['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP', 'EINVAL'].includes(error.code)) throw error;
      t.skip(`Symlink creation unsupported: ${error.code}`);
      return;
    }
    rejected(verify);
  });
});

test('collects all payloads before opening lock and sanitizes lock read failures', (t) => {
  fixture(({ managed, lock, verify, marker }) => {
    const original = fs.readFileSync;
    const reads = [];
    try {
      t.mock.method(fs, 'readFileSync', (file, ...args) => {
        reads.push(file);
        if (file === managed('lock.json')) throw new Error(`SECRET EACCES ${file}`);
        return original(file, ...args);
      });
      rejected(verify);
      const sequence = [...lock.files.map((file) => path.join(path.dirname(managed('')), file.path)), managed('lock.json')];
      assert.deepEqual(reads, [...sequence, ...sequence]);
    } finally { t.mock.restoreAll(); }
    assert.equal(verify(), true);
    assert.equal(fs.existsSync(marker), false);
  });
});
