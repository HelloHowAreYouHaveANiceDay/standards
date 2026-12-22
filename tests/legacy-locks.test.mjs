import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureLegacy, captureLegacyLocks } from '../src/legacy-baseline.mjs';

const hash = 'a'.repeat(64);
const record = `${hash}  dir/file\n`;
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
  const make = (entries = [], profiles = { base: '1.2.3', 'go-strict': '1.2.3' }) => {
    const top = [];
    if (entries !== null) top.push(['.standards', tree(entries), '040000', 'tree']);
    if (profiles !== null) top.push(['.standards.json', blob(JSON.stringify({ profiles }))]);
    return git(['commit-tree', tree(top)], 'fixture\n');
  };
  return { root, git, blob, tree, make };
}
function failure(fn) {
  let caught;
  assert.throws(fn, (e) => {
    caught = e;
    assert.equal(Object.getPrototypeOf(e), Error.prototype);
    assert.equal(e.message, 'Unable to capture legacy locks');
    assert.deepEqual(Object.getOwnPropertyNames(e).sort(), ['message', 'stack']);
    return true;
  });
  return caught;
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

test('exact identities, kinds, order, missing and fresh results across installation forms', (t) => {
  const f = fixture(t);
  const oid = f.blob(record);
  const bad = f.blob('malformed');
  const entries = [['generated.SHA256SUMS', oid], ['base.SHA256SUMS', bad], ['.SHA256SUMS', oid],
    ['\uFEFFbase.SHA256SUMS', oid], ['Z.SHA256SUMS', oid], ['😀.SHA256SUMS', oid], ['\uE000.SHA256SUMS', oid]];
  for (const profiles of [null, { base: '1.2.3', 'go-strict': '1.2.3' },
    { base: '1.2.3', custom: '1.0.0', generated: '1.0.0', 'bad\n': '1.0.0', Bad: '1.0.0' }]) {
    const commit = f.make(entries, profiles);
    const baseline = captureLegacy(f.root, commit);
    const result = captureLegacyLocks(f.root, commit);
    const expected = { baseline, locks: entries.map(([name, oid]) => ({ name, oid,
      kind: name === 'generated.SHA256SUMS' ? 'generated' : name === 'base.SHA256SUMS' && profiles ? 'profile' : 'unexpected',
      entries: oid === bad ? null : [{ path: 'dir/file', sha256: hash }] }))
      .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    missing: profiles === null ? [] : [Object.hasOwn(profiles, 'custom') ? 'custom.SHA256SUMS' : 'go-strict.SHA256SUMS'] };
    assert.deepEqual(result, expected);
    result.locks[0].entries[0].path = 'changed';
    result.baseline.plan.reasons.push('changed');
    result.missing.push('changed');
    assert.deepEqual(captureLegacyLocks(f.root, commit), expected);
  }
  const mapped = f.make([['go-strict.SHA256SUMS', oid], ['base.SHA256SUMS', oid]]);
  assert.equal(captureLegacyLocks(f.root, mapped).baseline.plan.status, 'mapped');
  assert.deepEqual(captureLegacyLocks(f.root, mapped).missing, []);
  const missing = f.make(null, { z: '1.0.0', a: '1.0.0', generated: '1.0.0', 'a\\n': '1.0.0' });
  assert.deepEqual(captureLegacyLocks(f.root, missing).missing, ['a.SHA256SUMS', 'z.SHA256SUMS']);
  for (const entries of [null, []]) {
    const commit = f.make(entries);
    assert.deepEqual(captureLegacyLocks(f.root, commit), { baseline: captureLegacy(f.root, commit), locks: [],
      missing: ['base.SHA256SUMS', 'go-strict.SHA256SUMS'] });
  }
});

test('all kinds parse strictly and never return partial entries', (t) => {
  const f = fixture(t);
  const malformed = ['', '\n', record + '\n', '\n' + record, record + record, '\uFEFF' + record,
    record.replace('\n', '\r\n'), record + 'bad', Buffer.from([255]), `${hash}  a\tfile`, `${hash}  a\x7ffile`,
    `${hash.toUpperCase()}  a`, `${hash} a`, `${hash}  a `,
    ...['/a', 'C:a', 'a\\b', 'a//b', './a', 'a/../b', 'a/.GiT/b', 'a/.git', '.git'].map((p) => `${hash}  ${p}`)];
  for (const source of malformed) {
    const oid = f.blob(source);
    const commit = f.make(['base', 'generated', 'extra'].map((n) => [n + '.SHA256SUMS', oid]));
    assert.deepEqual(captureLegacyLocks(f.root, commit).locks.map((l) => l.entries), [null, null, null]);
  }
  const source = `${hash}  z\n${'b'.repeat(64)}  a b`;
  const commit = f.make([['base.SHA256SUMS', f.blob(source), '100755']]);
  assert.deepEqual(captureLegacyLocks(f.root, commit).locks[0].entries,
    [{ path: 'z', sha256: hash }, { path: 'a b', sha256: 'b'.repeat(64) }]);
});

test('raw suffix matching ignores unrelated bad names and does not recurse', (t) => {
  const f = fixture(t);
  const oid = f.blob(record);
  const nested = f.tree([['base.SHA256SUMS', oid]]);
  const commit = f.make([[Buffer.from([255]), oid], ['base.sha256sums', oid], ['nested', nested, '040000', 'tree']]);
  assert.deepEqual(captureLegacyLocks(f.root, commit).locks, []);
  const badName = Buffer.concat([Buffer.from([255]), Buffer.from('.SHA256SUMS')]);
  failure(() => captureLegacyLocks(f.root, f.make([[badName, oid]])));
});

test('wrong modes, missing objects, invalid inputs and exceeded bounds fail with fresh sanitized Errors', (t) => {
  const f = fixture(t);
  const oid = f.blob(record);
  const seed = f.make();
  for (const [mode, type, object] of [['120000', 'blob', oid], ['040000', 'tree', f.tree([])], ['160000', 'commit', seed]]) {
    failure(() => captureLegacyLocks(f.root, f.make([['base.SHA256SUMS', object, mode, type]])));
  }
  for (const root of [null, '.', {}, f.root + '/missing']) failure(() => captureLegacyLocks(root, seed));
  for (const id of [null, 'HEAD', seed + '\n', oid, '0'.repeat(40)]) failure(() => captureLegacyLocks(f.root, id));
  assert.notEqual(failure(() => captureLegacyLocks(f.root, 'HEAD')), failure(() => captureLegacyLocks(f.root, 'HEAD')));
  const sixtyFour = Array.from({ length: 64 }, (_, i) => [`${i}.SHA256SUMS`, oid]);
  assert.equal(captureLegacyLocks(f.root, f.make(sixtyFour)).locks.length, 64);
  failure(() => captureLegacyLocks(f.root, f.make([...sixtyFour, ['extra.SHA256SUMS', oid]])));
  const huge = f.blob('x'.repeat(4 * 1024 * 1024));
  failure(() => captureLegacyLocks(f.root, f.make([['huge.SHA256SUMS', huge]])));
  const chunk = f.blob('x'.repeat(2 * 1024 * 1024));
  const four = Array.from({ length: 4 }, (_, i) => [`${i}.SHA256SUMS`, chunk]);
  assert.equal(captureLegacyLocks(f.root, f.make(four)).locks.length, 4);
  failure(() => captureLegacyLocks(f.root, f.make([...four, ['extra.SHA256SUMS', oid]])));
  const commit = f.make([['base.SHA256SUMS', oid]]);
  rmSync(join(f.root, '.git/objects', oid.slice(0, 2), oid.slice(2)));
  failure(() => captureLegacyLocks(f.root, commit));
});

test('pinned inventory ignores newer dirty checkout, replacements and inherited Git overrides without writes', (t) => {
  const f = fixture(t);
  const oid = f.blob(record);
  const old = f.make([['base.SHA256SUMS', oid]]);
  const newer = f.make(null, {});
  const expected = captureLegacyLocks(f.root, old);
  f.git(['update-ref', 'HEAD', newer]);
  f.git(['read-tree', newer]);
  f.git(['replace', old, newer]);
  f.git(['replace', oid, f.blob('replacement')]);
  writeFileSync(join(f.root, '.standards.json'), 'dirty');
  const before = snapshot(f.root);
  const saved = process.env.GIT_DIR;
  try {
    process.env.GIT_DIR = '/missing/private';
    assert.deepEqual(captureLegacyLocks(f.root, old), expected);
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = saved;
  }
  assert.deepEqual(snapshot(f.root), before);
});
