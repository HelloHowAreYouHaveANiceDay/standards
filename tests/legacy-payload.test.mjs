import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureLegacyLocks, compareLegacyPayload } from '../src/legacy-baseline.mjs';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), 'legacy-lock-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' };
  const git = (args, input) => {
    const r = spawnSync('git', args, { cwd: root, env, input, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trimEnd();
  };
  git(['init', '--quiet', '--object-format=sha1']);
  const blob = (value) => git(['hash-object', '-w', '--stdin'], value);
  const tree = (entries) => git(['mktree', '-z'], Buffer.concat(entries.flatMap(([name, oid, mode = '100644', type = 'blob']) =>
    [Buffer.from(`${mode} ${type} ${oid}\t`), Buffer.from(name), Buffer.from([0])])));
  const make = (entries = [], profiles = {}, outside = []) => {
    const top = [...outside];
    if (entries !== null) top.push(['.standards', tree(entries), '040000', 'tree']);
    if (profiles !== null) top.push(['.standards.json', blob(JSON.stringify({ profiles }))]);
    return git(['commit-tree', tree(top)], 'fixture\n');
  };
  return { root, git, blob, tree, make };
}
function snapshot(root) {
  const files = {};
  function visit(dir, prefix = '') {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const name = prefix + e.name;
      if (e.isDirectory()) visit(join(dir, e.name), name + '/');
      else files[name] = readFileSync(join(dir, e.name)).toString('base64');
    }
  }
  visit(root);
  return files;
}

function failure(fn) {
  assert.throws(fn, (e) => {
    assert.equal(Object.getPrototypeOf(e), Error.prototype);
    assert.equal(e.message, 'Unable to compare legacy payload');
    assert.deepEqual(Object.getOwnPropertyNames(e).sort(), ['message', 'stack']);
    return true;
  });
}

test('all statuses, all lock kinds, conflicts, raw binary and exact unclaimed leaves', (t) => {
  const f = fixture(t);
  const bytes = Buffer.from([0, 255, 13, 10]);
  const blob = f.blob(bytes);
  const hash = sha(bytes);
  const records = (paths, h = hash) => f.blob(paths.map((p) => `${h}  ${p}\n`).join(''));
  const nested = f.tree([['free', blob], ['owned', blob, '100755'], ['link', blob, '120000']]);
  const seed = f.make();
  const entries = [
    ['base.SHA256SUMS', records(['.standards/d/owned', 'outside', 'absent/x', '.standards/d', '.standards/link/x', '.standards/sub', '.standards/missing', '.standards/other.SHA256SUMS'])],
    ['generated.SHA256SUMS', records(['outside', '.standards/d/owned'])],
    ['extra.SHA256SUMS', records(['outside'], '0'.repeat(64))],
    ['bad.SHA256SUMS', f.blob(`${hash}  ghost\nbad`)],
    ['other.SHA256SUMS', blob], ['d', nested, '040000', 'tree'],
    ['link', blob, '120000'], ['sub', seed, '160000', 'commit'], ['sub2', seed, '160000', 'commit'], ['\uFEFFfree', blob],
  ];
  const commit = f.make(entries, { base: '1.0.0', missing: '1.0.0' }, [['outside', blob]]);
  const result = compareLegacyPayload(f.root, commit);
  assert.deepEqual(Object.keys(result), ['inventory', 'claims', 'unclaimed']);
  assert.deepEqual(result.inventory, captureLegacyLocks(f.root, commit));
  const expected = [
    ['.standards/d', 'wrong-type', null, ['base.SHA256SUMS']],
    ['.standards/d/owned', 'match', hash, ['base.SHA256SUMS', 'generated.SHA256SUMS']],
    ['.standards/link/x', 'wrong-type', null, ['base.SHA256SUMS']],
    ['.standards/missing', 'missing', null, ['base.SHA256SUMS']],
    ['.standards/other.SHA256SUMS', 'match', hash, ['base.SHA256SUMS']],
    ['.standards/sub', 'wrong-type', null, ['base.SHA256SUMS']],
    ['absent/x', 'missing', null, ['base.SHA256SUMS']],
    ['outside', 'changed', hash, ['base.SHA256SUMS', 'extra.SHA256SUMS', 'generated.SHA256SUMS']],
  ].map(([path, status, sha256, locks]) => ({ path, locks, conflict: locks.length > 1, status, sha256 }));
  assert.deepEqual(result.claims, expected);
  assert.deepEqual(result.unclaimed, ['.standards/d/free', '.standards/d/link', '.standards/link', '.standards/sub2', '.standards/\uFEFFfree']);
  result.claims[0].locks.push('mutated');
  result.inventory.missing.push('mutated');
  result.unclaimed.length = 0;
  assert.deepEqual(compareLegacyPayload(f.root, commit).claims, expected);
});

test('UTF-16 ordering, exact UTF-8 segments, invalid vendor names and absent vendor', (t) => {
  const f = fixture(t);
  const bytes = 'payload';
  const blob = f.blob(bytes);
  const names = ['😀', '\uE000', 'Z', 'a', 'x\uFEFFa', 'é', 'é'];
  const lock = f.blob(names.map((name) => `${sha(bytes)}  ${name}\n`).join(''));
  const commit = f.make([['base.SHA256SUMS', lock]], {}, [...names.map((n) => [n, blob]), [Buffer.from([255]), blob]]);
  assert.deepEqual(compareLegacyPayload(f.root, commit).claims.map((c) => c.path), [...names].sort());
  assert.ok(compareLegacyPayload(f.root, commit).claims.every((c) => c.status === 'match'));
  const nested = f.tree([[Buffer.from([255]), blob]]);
  failure(() => compareLegacyPayload(f.root, f.make([['nested', nested, '040000', 'tree']])));
  assert.deepEqual(compareLegacyPayload(f.root, f.make(null)).unclaimed, []);
});

test('inclusive claim and leaf bounds and batched small payloads', (t) => {
  const f = fixture(t);
  const blob = f.blob('x');
  const names = Array.from({ length: 1024 }, (_, i) => `p${i}`);
  const lock = (paths) => f.blob(paths.map((p) => `${sha('x')}  ${p}\n`).join(''));
  const outside = names.map((n) => [n, blob]);
  assert.equal(compareLegacyPayload(f.root, f.make([['x.SHA256SUMS', lock(names)]], {}, outside)).claims.length, 1024);
  failure(() => compareLegacyPayload(f.root, f.make([['x.SHA256SUMS', lock([...names, 'extra'])]])));
  const leaves = Array.from({ length: 4096 }, (_, i) => [`p${i}`, blob]);
  assert.equal(compareLegacyPayload(f.root, f.make(leaves)).unclaimed.length, 4096);
  failure(() => compareLegacyPayload(f.root, f.make([...leaves, ['extra', blob]])));
});

test('sanitized failures and pinned reads leave dirty checkout and replacements unchanged', (t) => {
  const f = fixture(t);
  const blob = f.blob('x');
  const lock = f.blob(`${sha('x')}  outside\n`);
  const old = f.make([['base.SHA256SUMS', lock]], {}, [['outside', blob]]);
  const expected = compareLegacyPayload(f.root, old);
  const newer = f.make(null);
  f.git(['update-ref', 'HEAD', newer]);
  f.git(['read-tree', newer]);
  f.git(['replace', old, newer]);
  f.git(['replace', blob, f.blob('replacement')]);
  writeFileSync(join(f.root, 'outside'), 'dirty');
  const before = snapshot(f.root);
  const saved = process.env.GIT_DIR;
  try {
    process.env.GIT_DIR = '/missing';
    assert.deepEqual(compareLegacyPayload(f.root, old), expected);
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = saved;
  }
  assert.deepEqual(snapshot(f.root), before);
  for (const commit of ['HEAD', '0'.repeat(40), blob, old + '\n']) failure(() => compareLegacyPayload(f.root, commit));
  rmSync(join(f.root, '.git/objects', blob.slice(0, 2), blob.slice(2)));
  failure(() => compareLegacyPayload(f.root, old));
});

test('payload byte, framed output and additional subprocess bounds', (t) => {
  const f = fixture(t);
  const bytes = Buffer.alloc(2 * 1024 * 1024, 42);
  const blob = f.blob(bytes);
  const names = Array.from({ length: 16 }, (_, i) => `p${i}`);
  const lock = (paths, hash = sha(bytes)) => f.blob(paths.map((p) => `${hash}  ${p}\n`).join(''));
  const entries = names.map((p) => [p, blob]);
  assert.ok(compareLegacyPayload(f.root, f.make([['x.SHA256SUMS', lock(names)]], {}, entries)).claims.every((c) => c.status === 'match'));
  failure(() => compareLegacyPayload(f.root, f.make([['x.SHA256SUMS', lock([...names, 'extra'])]], {}, [...entries, ['extra', blob]])));
  const huge = f.blob(Buffer.alloc(4 * 1024 * 1024));
  failure(() => compareLegacyPayload(f.root, f.make([['x.SHA256SUMS', lock(['huge'])]], {}, [['huge', huge]])));
  let tree = f.tree([['leaf', f.blob('x')]]);
  for (let i = 0; i < 256; i++) tree = f.tree([['d', tree, '040000', 'tree']]);
  const path = 'deep/' + 'd/'.repeat(256) + 'leaf';
  failure(() => compareLegacyPayload(f.root, f.make([['x.SHA256SUMS', lock([path])]], {}, [['deep', tree, '040000', 'tree']])));
});

test('partial inventory and malformed records remain evidence without invented claims', (t) => {
  const f = fixture(t);
  const blob = f.blob('x');
  const good = `${sha('x')}  .standards/file\n`;
  for (const source of [good + good, good + 'incomplete', `${sha('x')}  ../bad\n`]) {
    const commit = f.make([['base.SHA256SUMS', f.blob(source)], ['file', blob]], { base: '1.0.0', missing: '1.0.0' });
    const result = compareLegacyPayload(f.root, commit);
    assert.deepEqual(result.inventory, captureLegacyLocks(f.root, commit));
    assert.deepEqual(result.inventory.missing, ['missing.SHA256SUMS']);
    assert.deepEqual(result.claims, []);
    assert.deepEqual(result.unclaimed, ['.standards/file']);
  }
  const seed = f.make();
  for (const root of [null, '.', {}, f.root + '/missing']) failure(() => compareLegacyPayload(root, seed));
  const badRoot = f.git(['commit-tree', f.tree([['.standards', blob]])], 'fixture\n');
  failure(() => compareLegacyPayload(f.root, badRoot));
});
