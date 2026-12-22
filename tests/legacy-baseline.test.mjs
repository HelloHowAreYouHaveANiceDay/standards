import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureLegacy } from '../src/legacy-baseline.mjs';
import { planLegacy } from '../src/legacy-plan.mjs';

const good = '{"profiles":{"base":"1.2.3","go-strict":"2.3.4"}}';
const identity = {
  GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
};
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'legacy-baseline-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))), ...identity };
  const git = (args, input) => fixtureGit(args, { cwd: root, env, input, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  git(['init', '--object-format=sha1', '--quiet']);
  const blob = (bytes) => fixtureBlob(root, git, bytes);
  const tree = (entries = []) => git(['mktree', '-z'], entries.join('\0') + (entries.length ? '\0' : ''));
  const vendor = tree([`100644 blob ${blob('vendored')}\tci.yml`]);
  const make = (manifest = good, hasVendor = true, extras = []) => {
    const manifestOid = manifest === undefined ? null : blob(manifest);
    const vendorOid = hasVendor ? vendor : null;
    const treeOid = tree([
      ...(manifestOid ? [`100644 blob ${manifestOid}\t.standards.json`] : []),
      ...(vendorOid ? [`040000 tree ${vendorOid}\t.standards`] : []), ...extras,
    ]);
    const commit = git(['commit-tree', treeOid], 'fixture\n');
    return { commit, manifestOid, vendorOid };
  };
  // Explicit undefined means absence in this helper, not its default parameter.
  const absent = (hasVendor) => {
    const treeOid = tree(hasVendor ? [`040000 tree ${vendor}\t.standards`] : []);
    return { commit: git(['commit-tree', treeOid], 'absent\n'), manifestOid: null, vendorOid: hasVendor ? vendor : null };
  };
  return { root, git, blob, tree, vendor, make, absent };
}
function sanitized(fn) {
  assert.throws(fn, (error) => {
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to capture legacy baseline');
    assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
    return true;
  });
}
function snapshot(root) {
  const files = {};
  const visit = (directory, prefix = '') => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) visit(join(directory, entry.name), name + '/');
      else files[name] = readFileSync(join(directory, entry.name)).toString('base64');
    }
  };
  visit(root);
  return files;
}

test('literal pinned identities and unchanged planner for empty, both partial directions, mapped and review', (t) => {
  const f = fixture(t);
  for (const vendor of [false, true]) {
    const missing = f.absent(vendor);
    assert.deepEqual(captureLegacy(f.root, missing.commit), { ...missing, plan: planLegacy(undefined, vendor) });
    for (const source of [good, '{"profiles":{}}', 'null', 'false', '0', '""', '[]', '{"profiles":{"unknown":"1.2.3"}}',
      '{"profiles":{"base":"1.2.3"},"x":{"a":1},"y":{"a":2}}',
      '{"profiles":{"base":"1.2.3"},"A":1,"a":2}']) {
      const baseline = f.make(source, vendor);
      assert.deepEqual(captureLegacy(f.root, baseline.commit), { ...baseline, plan: planLegacy(JSON.parse(source), vendor) });
    }
  }
});

test('malformed UTF-8, BOM, syntax and decoded duplicate names at any depth retain both identities', (t) => {
  const f = fixture(t);
  const malformed = ['', ' ', '{', '{} trailing', '\uFEFF' + good, Buffer.from([0xff]),
    Buffer.concat([Buffer.from('{"profiles":{},"x":"'), Buffer.from([0xc0, 0xaf]), Buffer.from('"}')]),
    '{"profiles":{"base":"1.0.0","base":"1.2.3"}}',
    '{"profiles":{},"profi\\u006ces":{"base":"1.2.3"}}',
    '{"profiles":{"base":"1.2.3"},"x":[{"a":1,"\\u0061":2}]}',
    '{"profiles":{"base":"1.2.3"},"x":{"__proto__":1,"__proto__":2}}'];
  for (const source of malformed) {
    for (const vendor of [false, true]) {
      const baseline = f.make(source, vendor);
      assert.deepEqual(captureLegacy(f.root, baseline.commit), { ...baseline, plan: planLegacy(null, vendor) });
    }
  }
});

test('pinned capture ignores HEAD, index, worktree, replacement refs, ambiguous refs and inherited overrides', (t) => {
  const f = fixture(t);
  const old = f.make();
  const newer = f.make('{"profiles":{}}', false);
  f.git(['update-ref', 'HEAD', newer.commit]);
  f.git(['read-tree', newer.commit]);
  writeFileSync(join(f.root, '.standards.json'), 'dirty private data');
  mkdirSync(join(f.root, '.standards'));
  writeFileSync(join(f.root, '.standards', 'dirty'), 'private');
  f.git(['replace', old.commit, newer.commit]);
  f.git(['update-ref', 'refs/heads/' + old.commit, newer.commit]);
  const before = snapshot(f.root);
  const overrides = { GIT_DIR: '/missing/private', GIT_WORK_TREE: '/missing/private',
    GIT_COMMON_DIR: '/missing/private', GIT_OBJECT_DIRECTORY: '/missing/private',
    GIT_ALTERNATE_OBJECT_DIRECTORIES: '/missing/private', GIT_INDEX_FILE: '/missing/private',
    GIT_NAMESPACE: 'private', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.bare', GIT_CONFIG_VALUE_0: 'true' };
  const saved = { ...process.env };
  try {
    Object.assign(process.env, overrides);
    const expected = { ...old, plan: planLegacy(JSON.parse(good), true) };
    assert.deepEqual(captureLegacy(f.root, old.commit), expected);
    const changed = captureLegacy(f.root, old.commit);
    changed.plan.components.go.mode = 'changed';
    changed.plan.reasons.push('changed');
    assert.deepEqual(captureLegacy(f.root, old.commit), expected);
  } finally {
    for (const key of Object.keys(overrides)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
  assert.deepEqual(snapshot(f.root), before);
});

test('byte-safe top-level names ignore unrelated tabs, newlines, invalid UTF-8 and case differences', (t) => {
  const f = fixture(t);
  const blob = f.blob('unrelated');
  const entries = ['a\tb', 'a\nb', '.Standards.json', '.Standards'];
  const baseline = f.make(good, true, entries.map((name) => `100644 blob ${blob}\t${name}`));
  assert.deepEqual(captureLegacy(f.root, baseline.commit), { ...baseline, plan: planLegacy(JSON.parse(good), true) });
  const rawTree = Buffer.concat([Buffer.from(`100644 blob ${blob}\t`), Buffer.from([0xff]), Buffer.from('\0')]);
  const treeOid = f.git(['mktree', '-z'], rawTree);
  const commit = f.git(['commit-tree', treeOid], 'raw names\n');
  assert.deepEqual(captureLegacy(f.root, commit), { commit, manifestOid: null, vendorOid: null, plan: planLegacy(undefined, false) });
});

test('wrong manifest and vendor modes and types throw sanitized fresh Errors', (t) => {
  const f = fixture(t);
  const blob = f.blob(good);
  const seed = f.make();
  for (const name of ['.standards.json', '.standards']) {
    for (const [mode, type, oid] of [['120000', 'blob', blob], ['160000', 'commit', seed.commit],
      ...(name === '.standards.json' ? [['040000', 'tree', f.vendor]] : [['100644', 'blob', blob], ['100755', 'blob', blob]])]) {
      const tree = f.tree([`${mode} ${type} ${oid}\t${name}`]);
      const commit = f.git(['commit-tree', tree], 'wrong mode\n');
      sanitized(() => captureLegacy(f.root, commit));
    }
  }
  const tree = f.tree([`100755 blob ${blob}\t.standards.json`]);
  const commit = f.git(['commit-tree', tree], 'executable manifest\n');
  assert.deepEqual(captureLegacy(f.root, commit), { commit, manifestOid: blob, vendorOid: null, plan: planLegacy(JSON.parse(good), false) });
});

test('invalid roots and IDs, noncommit objects and required read failures are sanitized', (t) => {
  const f = fixture(t);
  const baseline = f.make();
  for (const root of [null, {}, new String(f.root), '.', join(f.root, 'missing'), join(f.root, '.git')]) {
    sanitized(() => captureLegacy(root, baseline.commit));
  }
  mkdirSync(join(f.root, 'child'));
  sanitized(() => captureLegacy(join(f.root, 'child'), baseline.commit));
  for (const id of [undefined, null, 42, new String(baseline.commit), 'HEAD', baseline.commit.slice(0, 12),
    baseline.commit.toUpperCase(), baseline.commit + '\n', baseline.commit + '^{}', '0'.repeat(40), baseline.manifestOid, f.vendor]) {
    sanitized(() => captureLegacy(f.root, id));
  }
  const first = assertError(() => captureLegacy(f.root, 'HEAD'));
  const second = assertError(() => captureLegacy(f.root, 'HEAD'));
  assert.notEqual(first, second);
  rmSync(join(f.root, '.git', 'objects', baseline.manifestOid.slice(0, 2), baseline.manifestOid.slice(2)));
  sanitized(() => captureLegacy(f.root, baseline.commit));
});
function assertError(fn) {
  try { fn(); } catch (error) { return error; }
  assert.fail('expected an error');
}

test('manifest stdout overflow is a capture failure, not malformed JSON', (t) => {
  const f = fixture(t);
  const baseline = f.make('"' + 'x'.repeat(4 * 1024 * 1024) + '"');
  sanitized(() => captureLegacy(f.root, baseline.commit));
});


test('deep valid JSON and escaped punctuation keep JSON.parse semantics', (t) => {
  const f = fixture(t);
  const source = '{"profiles":{"base":"1.2.3"},"extra":' + '['.repeat(15000) +
    '{"quote\\\"colon:":"braces{}[],:","a":1,"A":2}' + ']'.repeat(15000) + '}';
  const baseline = f.make(source);
  assert.deepEqual(captureLegacy(f.root, baseline.commit), { ...baseline, plan: planLegacy(JSON.parse(source), true) });
});

test('tags are not peeled, .git links are rejected, and missing root trees fail', (t) => {
  const f = fixture(t);
  const baseline = f.make();
  const tag = f.git(['mktag'], `object ${baseline.commit}\ntype commit\ntag fixture\ntagger Fixture <fixture@example.invalid> 946684800 +0000\n\ntag\n`);
  sanitized(() => captureLegacy(f.root, tag));
  const linkedRoot = join(f.root, 'linked');
  mkdirSync(linkedRoot);
  symlinkSync(join(f.root, '.git'), join(linkedRoot, '.git'), process.platform === 'win32' ? 'junction' : 'dir');
  sanitized(() => captureLegacy(linkedRoot, baseline.commit));
  const tree = f.git(['show', '-s', '--format=%T', baseline.commit]);
  rmSync(join(f.root, '.git', 'objects', tree.slice(0, 2), tree.slice(2)));
  sanitized(() => captureLegacy(f.root, baseline.commit));
});

test('fixture blobs preserve exact bytes and leave no temporary inputs', (t) => {
  const f = fixture(t);
  const before = readdirSync(f.root).sort();
  const inputs = ['', Buffer.alloc(0), 'UTF-8: café\r\n',
    Buffer.from([0, 255, 13, 10, 128, 0, 13, 10]), Buffer.alloc(3 * 1024 * 1024 + 7, 0xa5)];
  for (const input of inputs) {
    const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
    const expected = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    assert.equal(f.blob(input), expected);
    assert.deepEqual(readdirSync(f.root).sort(), before);
  }
});

test('fixture blob inputs are unique regular files and clean up on callback failure', (t) => {
  const f = fixture(t);
  const sentinel = join(f.root, 'keep');
  writeFileSync(sentinel, 'untouched');
  const before = readdirSync(f.root).sort();
  let outerFile;
  const result = fixtureBlob(f.root, (...args) => {
    assert.equal(args.length, 1); // No stdin payload.
    assert.deepEqual(args[0].slice(0, -1), ['hash-object', '-w', '--no-filters', '--']);
    outerFile = args[0].at(-1);
    assert.equal(statSync(outerFile).isFile(), true);
    assert.deepEqual(readFileSync(outerFile), Buffer.from('outer'));
    assert.throws(() => fixtureBlob(f.root, (innerArgs) => {
      const innerFile = innerArgs.at(-1);
      assert.notEqual(innerFile, outerFile);
      assert.equal(statSync(innerFile).isFile(), true);
      throw new Error('controlled callback failure');
    }, ''), { message: 'controlled callback failure' });
    assert.deepEqual(readFileSync(outerFile), Buffer.from('outer'));
    return 'callback result';
  }, 'outer');
  assert.equal(result, 'callback result');
  assert.deepEqual(readdirSync(f.root).sort(), before);
  assert.equal(readFileSync(sentinel, 'utf8'), 'untouched');
});

test('fixture Git failures are redacted and remove blob inputs', (t) => {
  const f = fixture(t);
  const before = readdirSync(f.root).sort();
  const redacted = (error) => {
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Fixture Git failed');
    assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
    assert.equal(error.stack.includes('PRIVATE-fixture-marker'), false);
    return true;
  };
  assert.throws(() => f.git(['PRIVATE-fixture-marker'], 'PRIVATE-fixture-marker'), redacted);
  assert.throws(() => fixtureBlob(f.root, (args) => fixtureGit(args, {
    cwd: join(f.root, 'PRIVATE-fixture-marker'), encoding: 'utf8',
  }), 'PRIVATE-fixture-marker'), redacted);
  assert.deepEqual(readdirSync(f.root).sort(), before);
});
