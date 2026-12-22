import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { collectInventory } from '../src/collect.mjs';
import { verifyInventory } from '../src/inventory.mjs';

function fixture(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'collect-'));
  try {
    fs.mkdirSync(path.join(root, '.standards'));
    fs.writeFileSync(path.join(root, '.standards/lock.json'), 'not JSON');
    return run(root, (name) => path.join(root, '.standards', name));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
function rejected(run) {
  let first;
  for (let i = 0; i < 2; i++) {
    assert.throws(run, (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to collect inventory');
      assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
      assert.notEqual(error, first);
      first = error;
      return true;
    });
  }
}
function supported(t, operation) {
  try { operation(); return true; } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP', 'EINVAL', 'ENOENT'].includes(error.code)) throw error;
    t.skip(`Fixture operation unavailable: ${error.code}`);
    return false;
  }
}

test('collects sorted raw binary and hidden leaves without reading lock or executing code', (t) => {
  fixture((root, managed) => {
    const marker = path.join(root, 'executed');
    const payloads = {
      'z.bin': Buffer.from([0, 255, 128, 13, 10]),
      '.hidden': Buffer.from('hidden\0bytes'),
      'A/x': Buffer.from('upper'),
      'a-file': Buffer.from('lower'),
      'sub/lock.json': Buffer.from('nested lock is payload'),
      'sentinel.mjs': Buffer.from(`import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'ran');`),
    };
    for (const [name, bytes] of Object.entries(payloads).reverse()) {
      fs.mkdirSync(path.dirname(managed(name)), { recursive: true });
      fs.writeFileSync(managed(name), bytes);
    }
    fs.mkdirSync(managed('empty'));
    fs.writeFileSync(path.join(root, 'ignored unsafe name'), 'ignored');
    const original = fs.readFileSync;
    const reads = [];
    try {
      t.mock.method(fs, 'readFileSync', (file, ...args) => {
        reads.push(file);
        assert.notEqual(file, managed('lock.json'));
        return original(file, ...args);
      });
      const expected = Object.keys(payloads).sort().map((name) => ({
        path: `.standards/${name}`, type: 'file',
        sha256: createHash('sha256').update(payloads[name]).digest('hex'),
      }));
      assert.deepEqual(collectInventory(root), expected);
      assert.deepEqual(collectInventory(root), expected);
      assert.equal(reads.length, 2 * expected.length);
    } finally { t.mock.restoreAll(); }
    assert.equal(fs.existsSync(marker), false);
  });
});

test('real comparator accepts collection and rejects changed bytes, missing and extra leaves', () => {
  fixture((root, managed) => {
    fs.writeFileSync(managed('payload'), Buffer.from([0, 1, 255]));
    const expected = collectInventory(root);
    const paths = { '.standards/payload': 'fixture' };
    assert.equal(verifyInventory(paths, expected, collectInventory(root)), true);
    fs.writeFileSync(managed('payload'), Buffer.from([0, 2, 255]));
    assert.throws(() => verifyInventory(paths, expected, collectInventory(root)), /Digest mismatch/);
    fs.unlinkSync(managed('payload'));
    assert.throws(() => verifyInventory(paths, expected, collectInventory(root)), /File-set mismatch/);
    fs.writeFileSync(managed('payload'), Buffer.from([0, 1, 255]));
    fs.writeFileSync(managed('extra'), 'extra');
    assert.throws(() => verifyInventory(paths, expected, collectInventory(root)), /File-set mismatch/);
  });
});

test('lock-only and empty valid directories return an empty inventory', () => {
  fixture((root, managed) => {
    fs.mkdirSync(managed('empty'));
    assert.deepEqual(collectInventory(root), []);
  });
});

test('rejects invalid root arguments and absent or non-directory roots', () => {
  fixture((root, managed) => {
    for (const bad of [null, undefined, 1, {}, [], Buffer.from(root), '', '.', 'relative',
      `${root}\0secret`, `${root}${path.sep}`, `${root}${path.sep}.${path.sep}x`,
      path.join(root, 'missing'), managed('lock.json')]) rejected(() => collectInventory(bad));
  });
});

test('requires exact real managed directory and regular lock', async (t) => {
  for (const kind of ['missing managed', 'file managed', 'missing lock', 'directory lock', 'variant lock']) {
    await t.test(kind, () => fixture((root, managed) => {
      if (kind.endsWith('managed')) {
        fs.rmSync(managed(''), { recursive: true });
        if (kind === 'file managed') fs.writeFileSync(managed(''), 'secret');
      } else {
        fs.unlinkSync(managed('lock.json'));
        if (kind === 'directory lock') fs.mkdirSync(managed('lock.json'));
        if (kind === 'variant lock') fs.writeFileSync(managed('LOCK.JSON'), 'secret');
      }
      rejected(() => collectInventory(root));
    }));
  }
});

test('rejects unsafe names before reading payloads', async (t) => {
  for (const name of ['space name', 'trailing.', 'é', 'line\nbreak', 'final\n', 'back\\slash']) {
    await t.test(JSON.stringify(name), (t) => fixture((root, managed) => {
      if (!supported(t, () => fs.writeFileSync(managed(name), 'SECRET'))) return;
      try {
        t.mock.method(fs, 'readFileSync', () => assert.fail('must validate before opening'));
        rejected(() => collectInventory(root));
      } finally { t.mock.restoreAll(); }
    }));
  }
});

test('rejects case collisions including empty directories and root/lock variants', async (t) => {
  for (const kind of ['files', 'directories', 'root', 'lock']) {
    await t.test(kind, (t) => fixture((root, managed) => {
      if (kind === 'root') fs.mkdirSync(path.join(root, '.STANDARDS'), { recursive: true });
      if (kind === 'lock') fs.writeFileSync(managed('LOCK.JSON'), 'variant');
      if (kind === 'files' || kind === 'directories') {
        const make = kind === 'files' ? (p) => fs.writeFileSync(p, '') : (p) => fs.mkdirSync(p, { recursive: true });
        make(managed('Twin')); make(managed('twin'));
      }
      const names = fs.readdirSync(kind === 'root' ? root : managed(''));
      const pair = kind === 'root' ? ['.standards', '.STANDARDS']
        : kind === 'lock' ? ['lock.json', 'LOCK.JSON'] : ['Twin', 'twin'];
      if (!pair.every((name) => names.includes(name))) {
        t.skip('Filesystem cannot represent case-distinct siblings');
        return;
      }
      rejected(() => collectInventory(root));
    }));
  }
});

test('rejects symlinked root, managed directory, lock and nested file/directory', async (t) => {
  for (const kind of ['root', 'managed', 'lock', 'file', 'directory']) {
    await t.test(kind, (t) => fixture((root, managed) => {
      let input = root;
      let source;
      let destination;
      if (kind === 'root') {
        source = root; destination = path.join(root, 'root-link'); input = destination;
      } else if (kind === 'managed') {
        source = path.join(root, 'real-managed'); fs.renameSync(managed(''), source); destination = managed('');
      } else if (kind === 'lock') {
        source = path.join(root, 'real-lock'); fs.renameSync(managed('lock.json'), source); destination = managed('lock.json');
      } else {
        fs.mkdirSync(managed('nested'));
        source = path.join(root, 'outside'); destination = managed('nested/link');
        if (kind === 'file') fs.writeFileSync(source, 'SECRET'); else fs.mkdirSync(source);
      }
      if (!supported(t, () => fs.symlinkSync(source, destination, kind === 'lock' || kind === 'file' ? 'file' : 'dir'))) return;
      rejected(() => collectInventory(input));
    }));
  }
});

test('rejects hard-linked lock and nested payload', async (t) => {
  for (const name of ['lock.json', 'nested/payload']) {
    await t.test(name, (t) => fixture((root, managed) => {
      if (name !== 'lock.json') {
        fs.mkdirSync(managed('nested')); fs.writeFileSync(managed(name), 'SECRET');
      }
      if (!supported(t, () => fs.linkSync(managed(name), path.join(root, 'alias')))) return;
      rejected(() => collectInventory(root));
    }));
  }
});

test('sanitizes enumeration, metadata, special-entry and read failures and never reads lock', (t) => {
  fixture((root, managed) => {
    fs.writeFileSync(managed('payload'), 'SECRET');
    for (const method of ['readdirSync', 'lstatSync', 'readFileSync']) {
      try {
        t.mock.method(fs, method, () => { throw new Error(`SECRET ${root} raw OS diagnostics`); });
        rejected(() => collectInventory(root));
      } finally { t.mock.restoreAll(); }
    }
    const original = fs.lstatSync;
    try {
      t.mock.method(fs, 'lstatSync', (file, ...args) => file === managed('payload')
        ? { isDirectory: () => false, isFile: () => false } : original(file, ...args));
      t.mock.method(fs, 'readFileSync', () => assert.fail('must reject special entry before opening'));
      rejected(() => collectInventory(root));
    } finally { t.mock.restoreAll(); }
    assert.equal(collectInventory(root).length, 1);
  });
});


test('validates literal names and collisions before metadata or reads on every host', (t) => {
  fixture((root, managed) => {
    const original = fs.readdirSync;
    for (const [directory, names] of [
      [root, ['.STANDARDS']], [root, ['.standards', '.STANDARDS']],
      [managed(''), ['lock.json', 'LOCK.JSON']],
      [managed(''), ['lock.json', 'Twin', 'twin']],
      [managed(''), ['lock.json', '.']], [managed(''), ['lock.json', '..']],
      [managed(''), ['lock.json', '']], [managed(''), ['lock.json', 'final\n']],
    ]) {
      try {
        t.mock.method(fs, 'readdirSync', (file, ...args) => file === directory ? names : original(file, ...args));
        t.mock.method(fs, 'readFileSync', () => assert.fail('invalid namespace must not be read'));
        rejected(() => collectInventory(root));
      } finally { t.mock.restoreAll(); }
    }
  });
});

test('a later read failure returns no inventory and never opens the lock', (t) => {
  fixture((root, managed) => {
    fs.writeFileSync(managed('a'), 'first');
    fs.writeFileSync(managed('z'), 'SECRET');
    const original = fs.readFileSync;
    const reads = [];
    try {
      t.mock.method(fs, 'readFileSync', (file, ...args) => {
        reads.push(file);
        if (file === managed('z')) throw new Error(`EACCES SECRET ${file}`);
        return original(file, ...args);
      });
      rejected(() => collectInventory(root));
      assert.deepEqual(reads, [managed('a'), managed('z'), managed('a'), managed('z')]);
    } finally { t.mock.restoreAll(); }
  });
});
