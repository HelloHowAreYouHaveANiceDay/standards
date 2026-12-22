import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureLegacyCi, compareLegacyPayload } from '../src/legacy-baseline.mjs';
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
const valid = { schema: 'ci-local/1', os_required: 'any', suites: [
  { id: 'test', run: ['do not execute'], required: false, os: 'linux', paths: ['src/**'], if_exists: ['x'], extra: 1 },
], unknown: { retained: true } };
const signer = 'person namespaces="ci-result@hhay" valid-before="20300101" ssh-ed25519 deliberately-not-a-key\r\n';
function pin(f, suites, signers, mode = '100644') {
  const vendor = signers === undefined ? [] : [['ci-local', f.tree([
    ['allowed_signers.org', f.blob(signers), mode],
    ['ci.mjs', f.blob("throw new Error('inspected code must never load');")],
  ]), '040000', 'tree']];
  return f.make(vendor, { missing: '1.0.0' }, suites === undefined ? [] : [
    ['ci', f.tree([['suites.json', f.blob(suites), mode]]), '040000', 'tree'],
  ]);
}
const empty = (status) => ({ status, oid: null, sha256: null, text: null });
function check(f, commit) {
  const result = captureLegacyCi(f.root, commit);
  assert.deepEqual(Object.keys(result), ['payload', 'suites', 'signers']);
  assert.deepEqual(result.payload, compareLegacyPayload(f.root, commit));
  return result;
}
function failure(fn) {
  assert.throws(fn, (e) => {
    assert.equal(Object.getPrototypeOf(e), Error.prototype);
    assert.equal(e.message, 'Unable to capture legacy CI');
    assert.deepEqual(Object.getOwnPropertyNames(e).sort(), ['message', 'stack']);
    return true;
  });
}
test('declared evidence preserves bytes, selectors and partial payload; pinned, independent, read only', (t) => {
  const f = fixture(t);
  const text = JSON.stringify(valid, null, 2).replaceAll('\n', '\r\n');
  const commit = pin(f, text, signer, '100755');
  const expected = check(f, commit);
  for (const [name, source] of [['suites', text], ['signers', signer]]) {
    assert.deepEqual(expected[name], { status: 'declared', oid: f.blob(source), sha256: sha(source), text: source });
  }
  const newer = pin(f, '{}', '# only comments');
  f.git(['update-ref', 'HEAD', newer]);
  f.git(['read-tree', newer]);
  writeFileSync(join(f.root, 'dirty'), 'untouched');
  const before = snapshot(f.root);
  const captured = captureLegacyCi(f.root, commit);
  captured.payload.inventory.missing.push('mutation');
  captured.suites.text = 'mutation';
  assert.deepEqual(check(f, commit), expected);
  assert.deepEqual(snapshot(f.root), before);
});
test('suites malformed and unsupported retain raw hashes and decoded text', (t) => {
  const f = fixture(t);
  const cases = [
    ['{', 'malformed'], ['null', 'malformed'], ['[]', 'malformed'], ['{}', 'malformed'],
    ['{"schema":1}', 'malformed'], ['{"schema":"future","suites":null}', 'unsupported'],
    ['{"schema":"ci-local/1"}', 'malformed'],
    ['{"schema":"future","nested":{"a":1,"\\u0061":2}}', 'malformed'],
    ['{"schema":"future","nested":[{"a":1,"a":2}]}', 'malformed'],
    ['\uFEFF' + JSON.stringify(valid), 'malformed'],
    [JSON.stringify(valid) + '\0', 'malformed'],
    [JSON.stringify({ ...valid, suites: [null] }), 'malformed'],
    [JSON.stringify({ ...valid, suites: [{ id: { toString: null } }] }), 'malformed'],
    [Buffer.from([255]), 'malformed'],
  ];
  for (const [source, status] of cases) {
    const result = check(f, pin(f, source, signer));
    assert.deepEqual(result.suites, { status, oid: f.blob(source), sha256: sha(source),
      text: Buffer.isBuffer(source) ? null : source });
    assert.equal(result.signers.status, 'declared');
  }
});
test('signer lint only, blank and comment rejection, invalid bytes, BOM and NUL', (t) => {
  const f = fixture(t);
  for (const source of ['', ' \r\n # comment\r\n', 'person ssh-ed25519 x',
    signer.replace('person', '*'), '\uFEFF' + signer, signer + '\0', Buffer.from([255])]) {
    const result = check(f, pin(f, JSON.stringify(valid), source));
    assert.deepEqual(result.signers, { status: 'malformed', oid: f.blob(source), sha256: sha(source),
      text: Buffer.isBuffer(source) ? null : source });
    assert.equal(result.suites.status, 'declared');
  }
});
test('missing ancestors and leaves, case sensitive paths and nonregular types', (t) => {
  const f = fixture(t);
  const blob = f.blob('target');
  const seed = f.make();
  const missing = check(f, f.make(null, null));
  assert.deepEqual(missing.suites, empty('missing'));
  assert.deepEqual(missing.signers, empty('missing'));
  for (const [mode, oid, type] of [['100644', blob, 'blob'], ['120000', blob, 'blob'], ['160000', seed, 'commit']]) {
    const commit = f.make([['ci-local', oid, mode, type]], {}, [['ci', oid, mode, type]]);
    const result = check(f, commit);
    assert.deepEqual(result.suites, empty('wrong-type'));
    assert.deepEqual(result.signers, empty('wrong-type'));
  }
  for (const mode of ['120000', '040000', '160000']) {
    const oid = mode === '040000' ? f.tree([]) : mode === '160000' ? seed : blob;
    const type = mode === '040000' ? 'tree' : mode === '160000' ? 'commit' : 'blob';
    const commit = f.make([['ci-local', f.tree([['allowed_signers.org', oid, mode, type]]), '040000', 'tree']], {},
      [['ci', f.tree([['suites.json', oid, mode, type]]), '040000', 'tree']]);
    const result = check(f, commit);
    assert.deepEqual(result.suites, empty('wrong-type'));
    assert.deepEqual(result.signers, empty('wrong-type'));
  }
  const emptyTree = f.tree([]);
  const leavesAbsent = check(f, f.make([['ci-local', emptyTree, '040000', 'tree']], {},
    [['ci', emptyTree, '040000', 'tree']]));
  assert.deepEqual(leavesAbsent.suites, empty('missing'));
  assert.deepEqual(leavesAbsent.signers, empty('missing'));
  const commit = f.make([['CI-local', f.tree([]), '040000', 'tree']], {},
    [['CI', f.tree([]), '040000', 'tree']]);
  assert.deepEqual(check(f, commit).suites, empty('missing'));
  assert.deepEqual(check(f, commit).signers, empty('missing'));
});
test('payload failures and evidence output bounds are redacted plain errors', (t) => {
  const f = fixture(t);
  const seed = pin(f, JSON.stringify(valid), signer);
  for (const commit of ['HEAD', '0'.repeat(40), seed + '\n', f.blob('secret')]) {
    failure(() => captureLegacyCi(f.root, commit));
  }
  const badRoot = f.git(['commit-tree', f.tree([['.standards', f.blob('secret')]])], 'fixture\n');
  failure(() => captureLegacyCi(f.root, badRoot));
  const huge = Buffer.alloc(4 * 1024 * 1024, 65);
  for (const commit of [pin(f, huge, signer), pin(f, JSON.stringify(valid), huge)]) {
    failure(() => captureLegacyCi(f.root, commit));
  }
  // Seven-digit blob size: 54-byte header plus the trailing LF.
  const nearLimit = Buffer.alloc(4 * 1024 * 1024 - 55, 65);
  assert.equal(check(f, pin(f, nearLimit, signer)).suites.status, 'malformed');
  failure(() => captureLegacyCi(f.root, pin(f, Buffer.concat([nearLimit, Buffer.from('A')]), signer)));
  const oid = f.blob(signer);
  rmSync(join(f.root, '.git/objects', oid.slice(0, 2), oid.slice(2)));
  failure(() => captureLegacyCi(f.root, seed));
});
