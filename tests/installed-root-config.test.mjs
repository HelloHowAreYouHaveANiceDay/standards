import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { collectInventory } from '../src/collect.mjs';
import { verifyInventory } from '../src/inventory.mjs';
import { renderLock, verifyLock } from '../src/verify-lock.mjs';
import { verifyInstalled } from '../src/verify-installed.mjs';
import { planManifest } from '../src/plan-manifest.mjs';

const releaseRoot = fileURLToPath(new URL('../profiles/base/1.0.1/', import.meta.url));
const pairs = [
  ['.editorconfig', 'base'], ['.gitattributes', 'base'],
  ['.clang-format', 'c-base'], ['.prettierrc.json', 'typescript'], ['.golangci.yml', 'go'],
];
const row = (name, bytes) => ({ path: name, type: 'file',
  sha256: createHash('sha256').update(bytes).digest('hex') });
const release = (paths) => ({ paths, requires: {}, conflicts: [], options: {} });

// These local catalogs exercise the gate; they are not release authority.
function fixture(run, extra) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.root-config-test-'));
  try {
    const files = fs.readFileSync(path.join(releaseRoot, 'SHA256SUMS'), 'utf8').trim().split('\n')
      .map((line) => { const [sha256, name] = line.split('  '); return { path: name, type: 'file', sha256 }; });
    for (const file of files) {
      const bytes = fs.readFileSync(path.join(releaseRoot, file.path));
      assert.deepEqual(row(file.path, bytes), file, 'released bytes must match released sums');
      fs.mkdirSync(path.dirname(path.join(root, file.path)), { recursive: true });
      fs.writeFileSync(path.join(root, file.path), bytes);
    }
    const catalog = { base: { default: '1.0.1', versions: { '1.0.1': release(files.map((f) => f.path)) } } };
    const manifest = { schema: 2, components: { base: { version: '1.0.1' } } };
    if (extra) {
      const [name, owner] = extra;
      const bytes = Buffer.from([0, 255, 13, 10, 128]);
      files.push(row(name, bytes));
      fs.writeFileSync(path.join(root, name), bytes);
      catalog[owner] = { default: '1.0.0', versions: { '1.0.0': release([name]) } };
      manifest.components[owner] = { version: '1.0.0' };
    }
    const expected = { revision: 'a'.repeat(40), sha256: 'b'.repeat(64), checks: ['base'], files };
    const lock = path.join(root, '.standards/lock.json');
    fs.writeFileSync(lock, renderLock(manifest, catalog, expected));
    fs.writeFileSync(path.join(root, '.standards.json'), planManifest(null, manifest, catalog).after.bytes);
    run({ root, manifest, catalog, expected, lock,
      verify: () => verifyInstalled(root, manifest, catalog, expected) });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
const rejected = (verify) => assert.throws(verify, { message: 'Unable to verify installation' });

test('released base@1.0.1 passes with canonical v2 metadata; independent sums reject drift and refreshed lock', () => {
  fixture(({ root, manifest, catalog, expected, lock, verify }) => {
    assert.equal(verify(), true);
    assert.equal(verify(), true);
    assert.equal(collectInventory(root).length, 3, 'default collection still excludes root files');
    for (const name of ['.editorconfig', '.gitattributes']) {
      const original = fs.readFileSync(path.join(root, name));
      fs.appendFileSync(path.join(root, name), 'drift');
      rejected(verify);
      const refreshed = { ...expected, files: collectInventory(root, Object.fromEntries(expected.files.map((f) => [f.path, 'base']))) };
      fs.writeFileSync(lock, renderLock(manifest, catalog, refreshed));
      rejected(verify);
      fs.writeFileSync(path.join(root, name), original);
      fs.writeFileSync(lock, renderLock(manifest, catalog, expected));
      assert.equal(verify(), true);
    }
  });
});

for (const pair of pairs.slice(2)) test(`selected ${pair[0]} belongs to ${pair[1]} and hashes raw bytes`, () => {
  fixture(({ root, expected, verify }) => {
    assert.equal(verify(), true);
    const file = expected.files.find((f) => f.path === pair[0]);
    assert.deepEqual(file, row(pair[0], Buffer.from([0, 255, 13, 10, 128])));
    fs.appendFileSync(path.join(root, pair[0]), '\n');
    rejected(verify);
  }, pair);
});

for (const [name, owner] of pairs) test(`exact ownership and path constraints for ${name}`, () => {
  const files = [row(name, Buffer.from('bytes'))];
  assert.equal(verifyInventory({ [name]: owner }, files, files), true);
  for (const wrong of ['wrong', owner.toUpperCase(), null, { toString: () => owner },
    ...(owner === 'typescript' ? ['ts-base'] : owner === 'go' ? ['go-base'] : [])]) {
    assert.throws(() => verifyInventory({ [name]: wrong }, files, files), /Invalid root owner/);
  }
  for (const bad of [name.toUpperCase(), `nested/${name}`, `./${name}`, `.standards/../${name}`, `${name}\n`]) {
    const rows = [row(bad, Buffer.from('bytes'))];
    assert.throws(() => verifyInventory({ [bad]: owner }, rows, rows));
  }
  assert.throws(() => verifyInventory({ [name]: owner }, [], files), /File-set mismatch/);
  assert.throws(() => verifyInventory({ [name]: owner }, files, [row(name, Buffer.from('drift'))]), /Digest mismatch/);
});

test('undeclared overrides and unrelated directories are ignored, regardless of their contents or types', () => {
  fixture(({ root, verify }) => {
    fs.mkdirSync(path.join(root, 'unrelated'));
    fs.writeFileSync(path.join(root, 'unrelated', 'unsafe name'), 'ignored');
    fs.mkdirSync(path.join(root, '.clang-format'));
    fs.writeFileSync(path.join(root, '.prettierrc.json'), 'custom override');
    fs.writeFileSync(path.join(root, '.golangci.yml'), 'custom override');
    fs.writeFileSync(path.join(root, '.GOLANGCI.YML'), 'undeclared alias');
    assert.equal(verify(), true);
  });
});

for (const [name, owner] of pairs) {
  for (const kind of ['missing', 'directory', 'case rename', 'case sibling', 'symlink', 'hardlink']) {
    test(`rejects ${kind} for declared ${name} before reading it`, (t) => {
      fixture(({ root, verify }) => {
        const file = path.join(root, name);
        if (kind === 'missing') fs.unlinkSync(file);
        if (kind === 'directory') { fs.unlinkSync(file); fs.mkdirSync(file); }
        if (kind === 'case rename') {
          fs.renameSync(file, path.join(root, 'temporary'));
          fs.renameSync(path.join(root, 'temporary'), path.join(root, name.toUpperCase()));
        }
        if (kind === 'case sibling') {
          // Also exercises sibling rejection on hosts that can represent both names.
          try { fs.writeFileSync(path.join(root, name.toUpperCase()), 'alias', { flag: 'wx' }); }
          catch (error) { if (error.code !== 'EEXIST') throw error; }
        }
        if (kind === 'symlink' || kind === 'hardlink') {
          const target = path.join(root, 'link-target');
          fs.renameSync(file, target);
          try {
            if (kind === 'symlink') fs.symlinkSync(target, file);
            else fs.linkSync(target, file);
          } catch (error) {
            if (!['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP', 'EINVAL'].includes(error.code)) throw error;
            t.skip(`Link setup unavailable: ${error.code}`); return;
          }
        }
        const read = fs.readFileSync;
        const readdir = fs.readdirSync;
        try {
          if (kind === 'case sibling') t.mock.method(fs, 'readdirSync', (directory, ...args) => {
            const names = readdir(directory, ...args);
            return directory === root && !names.includes(name.toUpperCase()) ? [...names, name.toUpperCase()] : names;
          });
          t.mock.method(fs, 'readFileSync', (input, ...args) => {
            assert.notEqual(input, file, 'invalid declared root must not be opened');
            return read(input, ...args);
          });
          rejected(verify);
        } finally { t.mock.restoreAll(); }
      }, owner === 'base' ? undefined : [name, owner]);
    });
  }
}

test('invalid ownership, inventory, or internal collection selection fails before payload reads', (t) => {
  fixture(({ root, manifest, catalog, expected }) => {
    const wrongOwner = structuredClone(catalog);
    wrongOwner.base.versions['1.0.1'].paths.push('.clang-format');
    const arbitrary = structuredClone(catalog);
    arbitrary.base.versions['1.0.1'].paths.push('unrelated/secret');
    const original = fs.readFileSync;
    const reads = [];
    try {
      t.mock.method(fs, 'readFileSync', (file, ...args) => { reads.push(file); return original(file, ...args); });
      for (const [candidate, expectations] of [
        [wrongOwner, expected], [arbitrary, expected],
        [catalog, { ...expected, files: expected.files.slice(1) }],
        [catalog, { ...expected, files: expected.files.map((f, i) => i ? f : { ...f, sha256: 'bad' }) }],
      ]) {
        assert.throws(() => verifyLock(root, manifest, candidate, expectations), { message: 'Unable to verify lock' });
        assert.throws(() => renderLock(manifest, candidate, expectations), { message: 'Unable to render lock' });
      }
      for (const selection of [{ 'unrelated/secret': 'base' }, { '.clang-format': 'base' },
        { '.EDITORCONFIG': 'base' }, { '.prettierrc.json': 'ts-base' }, null, []]) {
        assert.throws(() => collectInventory(root, selection), { message: 'Unable to collect inventory' });
      }
      assert.deepEqual(reads, []);
    } finally { t.mock.restoreAll(); }
  });
});

test('base need not declare roots; selection alone controls collection despite overrides and local lock claims', (t) => {
  fixture(({ root, manifest, catalog, expected, lock }) => {
    const selected = structuredClone(catalog);
    selected.base.versions['1.0.1'].paths = selected.base.versions['1.0.1'].paths.filter((name) => name.startsWith('.standards/'));
    const independent = { ...expected, files: expected.files.filter((file) => file.path.startsWith('.standards/')) };
    fs.writeFileSync(lock, renderLock(manifest, selected, independent));
    fs.mkdirSync(path.join(root, 'unrelated'));
    fs.writeFileSync(path.join(root, 'unrelated', 'unsafe name'), 'ignored');
    fs.writeFileSync(path.join(root, '.editorconfig'), 'repository override');
    fs.unlinkSync(path.join(root, '.gitattributes'));
    fs.mkdirSync(path.join(root, '.gitattributes'));
    const read = fs.readFileSync;
    const readdir = fs.readdirSync;
    try {
      t.mock.method(fs, 'readFileSync', (file, ...args) => {
        assert.notEqual(file, path.join(root, '.editorconfig'));
        assert.notEqual(file, path.join(root, '.gitattributes'));
        return read(file, ...args);
      });
      t.mock.method(fs, 'readdirSync', (directory, ...args) => {
        assert.notEqual(directory, path.join(root, 'unrelated'));
        assert.notEqual(directory, path.join(root, '.gitattributes'));
        return readdir(directory, ...args);
      });
      assert.equal(verifyInstalled(root, manifest, selected, independent), true);
      // Local lock content cannot enlarge the independently resolved selection.
      const local = JSON.parse(read(lock));
      local.files.push(row('.editorconfig', Buffer.from('repository override')));
      fs.writeFileSync(lock, JSON.stringify(local) + '\n');
      rejected(() => verifyInstalled(root, manifest, selected, independent));
    } finally { t.mock.restoreAll(); }
  });
});
