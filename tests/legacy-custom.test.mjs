import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureLegacyCustom, captureLegacyGuidance } from '../src/legacy-baseline.mjs';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), 'legacy-custom-fixture-'));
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
const empty = (path, status = 'missing') => ({ path, status, mode: null, oid: null, sha256: null, bytes: null });
function failure(fn) {
  let previous;
  for (let i = 0; i < 2; i++) assert.throws(fn, (e) => {
    assert.equal(Object.getPrototypeOf(e), Error.prototype);
    assert.equal(e.message, 'Unable to capture legacy custom files');
    assert.deepEqual(Object.getOwnPropertyNames(e).sort(), ['message', 'stack']);
    assert.notEqual(e, previous);
    assert.equal(String(e).includes('PRIVATE_MARKER'), false);
    previous = e;
    return true;
  });
}
test('pinned raw bytes, sorted case distinctions, independent buffers and no writes', (t) => {
  const f = fixture(t);
  const values = { wrapper: Buffer.from([255, 0, 239, 187, 191, 13, 10]),
    Config: Buffer.from(''), config: Buffer.from('\uFEFFa\r\n'), 'AGENTS.md': Buffer.from('guidance') };
  const oids = Object.fromEntries(Object.entries(values).map(([path, bytes]) => [path, f.blob(bytes)]));
  const commit = f.make([], {}, Object.keys(values).map((path) =>
    [path, oids[path], path === 'wrapper' ? '100755' : '100644']));
  const paths = ['wrapper', 'config', 'Config', 'AGENTS.md'];
  const original = [...paths];
  f.git(['update-ref', 'HEAD', f.make()]);
  writeFileSync(join(f.root, 'wrapper'), 'PRIVATE_MARKER dirty');
  const before = snapshot(f.root);
  const result = captureLegacyCustom(f.root, commit, paths);
  assert.deepEqual(Object.keys(result), ['guidance', 'files']);
  assert.deepEqual(result.guidance, captureLegacyGuidance(f.root, commit));
  assert.deepEqual(paths, original);
  assert.deepEqual(result.files, [...paths].sort().map((path) => ({ path, status: 'present',
    mode: path === 'wrapper' ? '100755' : '100644', oid: oids[path],
    sha256: sha(values[path]), bytes: values[path] })));
  result.files.at(-1).bytes.fill(0);
  assert.deepEqual(captureLegacyCustom(f.root, commit, ['wrapper']).files[0].bytes, values.wrapper);
  assert.deepEqual(captureLegacyCustom(f.root, commit, []), { guidance: result.guidance, files: [] });
  assert.deepEqual(snapshot(f.root), before);
});
test('missing components, prefix pairs, regular and nonregular ancestors and leaves', (t) => {
  const f = fixture(t);
  const seed = f.make();
  const leafOid = f.blob('bytes');
  const directory = f.tree([['leaf', leafOid]]);
  const commit = f.make([], {}, [ ['dir', directory, '040000', 'tree'],
    ['file', f.blob('regular')], ['link', f.blob('dir'), '120000'], ['sub', seed, '160000', 'commit'] ]);
  const paths = ['absent/leaf', 'dir/absent', 'dir', 'dir/leaf', 'file/child', 'link/leaf', 'link', 'sub', 'sub/leaf'];
  assert.deepEqual(captureLegacyCustom(f.root, commit, paths).files,
    [...paths].sort().map((path) => path === 'dir/leaf'
      ? { path, status: 'present', mode: '100644', oid: leafOid, sha256: sha(Buffer.from('bytes')), bytes: Buffer.from('bytes') }
      : empty(path, path.includes('absent') ? 'missing' : 'wrong-type')));
  assert.deepEqual(captureLegacyCustom(f.root, commit, ['Dir/leaf', 'dir/Leaf']).files,
    ['Dir/leaf', 'dir/Leaf'].map((path) => empty(path)));
  assert.equal(captureLegacyCustom(f.root, commit, ['dir/leaf']).files[0].status, 'present');
});
test('invalid lists and exact path grammar fail generically', (t) => {
  const f = fixture(t);
  const commit = f.make();
  const invalid = [null, {}, 'file', 1, [null], [1], [new String('a')], new Array(1),
    ['a', 'a'], Array.from({ length: 17 }, (_, i) => String(i))];
  for (const path of ['', '.', '..', '.git', '.GIT/x', 'x/.Git', 'a.', 'a/b.', '/a', 'a/',
    'a//b', 'a/b/c/d/e', 'a b', 'a\n', 'a\\b', 'é', 'a'.repeat(101), ':', '*']) invalid.push([path]);
  for (const paths of invalid) failure(() => captureLegacyCustom(f.root, commit, paths));
});
test('maximum disjoint depth fits 65 calls; valid component boundaries', (t) => {
  const f = fixture(t);
  const names = Array.from({ length: 16 }, (_, i) => 'p' + i);
  const top = names.map((name) => [name, f.tree([['b', f.tree([['c', f.tree([
    ['d', f.blob(name)],
  ]), '040000', 'tree']]), '040000', 'tree']]), '040000', 'tree']);
  const commit = f.make([], {}, top);
  assert.equal(captureLegacyCustom(f.root, commit, names.map((n) => n + '/b/c/d')).files.length, 16);
  const paths = ['a'.repeat(100), 'A_0-.x', '.gitignore', 'a/b/c/d'];
  assert.deepEqual(captureLegacyCustom(f.root, commit, paths).files, paths.sort().map((p) => empty(p)));
});
test('aggregate inclusive byte limit counts repeated OIDs; framing and upstream failures redact', (t) => {
  const f = fixture(t);
  const bytes = Buffer.alloc(2 * 1024 * 1024, 65);
  const oid = f.blob(bytes);
  const commit = f.make([], {}, ['a', 'b', 'c', 'd', 'e'].map((name) => [name, oid]));
  assert.equal(captureLegacyCustom(f.root, commit, ['a', 'b', 'c', 'd']).files.length, 4);
  failure(() => captureLegacyCustom(f.root, commit, ['a', 'b', 'c', 'd', 'e']));
  const near = Buffer.alloc(4 * 1024 * 1024 - 55, 65);
  const framed = f.make([], {}, [['near', f.blob(near)]]);
  assert.equal(captureLegacyCustom(f.root, framed, ['near']).files[0].bytes.length, near.length);
  const over = f.make([], {}, [['over', f.blob(Buffer.concat([near, Buffer.from('A')]))]]);
  failure(() => captureLegacyCustom(f.root, over, ['over']));
  for (const pin of ['PRIVATE_MARKER', '0'.repeat(40), f.blob('PRIVATE_MARKER')]) {
    failure(() => captureLegacyCustom(f.root, pin, []));
  }
  const upstream = f.make(null, null, [['.standards', f.blob('PRIVATE_MARKER')]]);
  failure(() => captureLegacyCustom(f.root, upstream, []));
  rmSync(join(f.root, '.git/objects', oid.slice(0, 2), oid.slice(2)));
  failure(() => captureLegacyCustom(f.root, commit, ['a']));
});
test('duplicate literal matches and malformed tree output abort rather than becoming missing', (t) => {
  const f = fixture(t);
  const oid = f.blob('PRIVATE_MARKER');
  const raw = (mode, name) => Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(oid, 'hex')]);
  for (const bytes of [Buffer.concat([raw('100644', 'target'), raw('100644', 'target')]),
    raw('100644', 'invalid/name')]) {
    const tree = f.git(['hash-object', '-w', '-t', 'tree', '--literally', '--stdin'], bytes);
    const commit = f.git(['commit-tree', tree], 'fixture\n');
    failure(() => captureLegacyCustom(f.root, commit, ['target']));
  }
});
