import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureLegacyCi, captureLegacyGuidance } from '../src/legacy-baseline.mjs';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), 'legacy-guidance-fixture-'));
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
const paths = ['AGENTS.md', 'CLAUDE.md', '.standards/CONTEXT.md', '.github/CODEOWNERS',
  'CODEOWNERS', 'docs/CODEOWNERS', '.github/PULL_REQUEST_TEMPLATE.md',
  'PULL_REQUEST_TEMPLATE.md', 'docs/PULL_REQUEST_TEMPLATE.md'];
const empty = (path, status = 'missing') => ({ path, status, oid: null, sha256: null, text: null });
function pin(f, records) {
  const top = [];
  const directories = new Map();
  for (const [path, value, mode = '100644', type = 'blob'] of records) {
    const parts = path.split('/');
    const entry = [parts.at(-1), type === 'blob' ? f.blob(value) : value, mode, type];
    if (parts.length === 1) top.push(entry);
    else {
      if (!directories.has(parts[0])) directories.set(parts[0], []);
      directories.get(parts[0]).push(entry);
    }
  }
  for (const [name, entries] of directories) top.push([name, f.tree(entries), '040000', 'tree']);
  return f.git(['commit-tree', f.tree(top)], 'fixture\n');
}
function check(f, commit) {
  const result = captureLegacyGuidance(f.root, commit);
  assert.deepEqual(Object.keys(result), ['ci', 'files']);
  assert.deepEqual(result.ci, captureLegacyCi(f.root, commit));
  assert.deepEqual(result.files.map(({ path }) => path), paths);
  for (const record of result.files) assert.deepEqual(Object.keys(record), ['path', 'status', 'oid', 'sha256', 'text']);
  return result;
}
function failure(fn) {
  let previous;
  for (let i = 0; i < 2; i++) assert.throws(fn, (e) => {
    assert.equal(Object.getPrototypeOf(e), Error.prototype);
    assert.equal(e.message, 'Unable to capture legacy guidance');
    assert.deepEqual(Object.getOwnPropertyNames(e).sort(), ['message', 'stack']);
    assert.notEqual(e, previous);
    previous = e;
    return true;
  });
}
test('nine simultaneous independent raw records, partial CI, pinned and read only', (t) => {
  const f = fixture(t);
  const values = ['worker\r\n', 'throw new Error("never execute")', '\uFEFFcontext\r\n',
    '* @owner\r\n', '', ' \t\r\n', 'template\0', Buffer.from([255]), '文書\r\n'];
  const commit = pin(f, paths.map((path, i) => [path, values[i], i % 2 ? '100755' : '100644']));
  const expected = check(f, commit);
  assert.deepEqual(expected.files, paths.map((path, i) => ({ path,
    status: [2, 6, 7].includes(i) ? 'malformed' : 'present',
    oid: f.blob(values[i]), sha256: sha(values[i]), text: i === 7 ? null : values[i] })));
  assert.equal(expected.ci.payload.inventory.baseline.vendorOid !== null, true);
  const newer = pin(f, [['AGENTS.md', 'newer']]);
  f.git(['update-ref', 'HEAD', newer]);
  f.git(['read-tree', newer]);
  writeFileSync(join(f.root, 'AGENTS.md'), 'dirty');
  const before = snapshot(f.root);
  const result = captureLegacyGuidance(f.root, commit);
  result.files[0].text = 'mutated';
  result.files.pop();
  result.ci.payload.inventory.missing.push('mutation');
  assert.deepEqual(check(f, commit), expected);
  assert.deepEqual(snapshot(f.root), before);
});
test('missing ancestors and leaves, exact case and no fallback', (t) => {
  const f = fixture(t);
  for (const commit of [pin(f, []), pin(f, [['agents.md', 'ignored'], ['.github/codeowners', 'ignored'],
    ['docs/pull_request_template.md', 'ignored'], ['.standards/context.md', 'ignored']])]) {
    assert.deepEqual(check(f, commit).files, paths.map((path) => empty(path)));
  }
  const result = check(f, pin(f, [['CODEOWNERS', 'root only']]));
  assert.deepEqual(result.files[3], empty('.github/CODEOWNERS'));
  assert.deepEqual(result.files[5], empty('docs/CODEOWNERS'));
  assert.equal(result.files[4].text, 'root only');
});
test('nonregular leaves and ancestors never follow symlinks or gitlinks', (t) => {
  const f = fixture(t);
  const seed = pin(f, []);
  for (const [mode, value, type] of [['120000', '/private/secret', 'blob'],
    ['040000', f.tree([]), 'tree'], ['160000', seed, 'commit']]) {
    const result = check(f, pin(f, paths.map((path) => [path, value, mode, type])));
    assert.deepEqual(result.files, paths.map((path) => empty(path, 'wrong-type')));
  }
  for (const [mode, value, type] of [['100644', 'secret', 'blob'], ['120000', 'docs', 'blob'],
    ['160000', seed, 'commit']]) {
    // .standards must remain a tree: wrong-type vendor is an upstream error.
    const result = check(f, pin(f, [['.github', value, mode, type], ['docs', value, mode, type]]));
    assert.deepEqual(result.files, paths.map((path) => empty(path,
      path.startsWith('.github/') || path.startsWith('docs/') ? 'wrong-type' : 'missing')));
  }
});
test('regular content is not parsed; BOM, NUL and invalid UTF-8 are malformed', (t) => {
  const f = fixture(t);
  for (const value of ['', ' \r\n', '{invalid', '\uFEFF', 'a\0b', Buffer.from([0xc0, 0xaf])]) {
    const result = check(f, pin(f, paths.map((path) => [path, value])));
    for (const record of result.files) assert.deepEqual(record, { path: record.path,
      status: Buffer.isBuffer(value) || value.includes('\0') || value.startsWith('\uFEFF') ? 'malformed' : 'present',
      oid: f.blob(value), sha256: sha(value), text: Buffer.isBuffer(value) ? null : value });
  }
});
test('upstream errors, unreadable objects and framed output bounds redact details', (t) => {
  const f = fixture(t);
  const seed = pin(f, [['AGENTS.md', 'private detail']]);
  for (const commit of ['HEAD', seed + '\n', '0'.repeat(40), f.blob('private')]) {
    failure(() => captureLegacyGuidance(f.root, commit));
  }
  failure(() => captureLegacyGuidance('relative/private', seed));
  const badVendor = pin(f, [['.standards', 'private detail']]);
  failure(() => captureLegacyGuidance(f.root, badVendor));
  const near = Buffer.alloc(4 * 1024 * 1024 - 55, 65);
  assert.equal(check(f, pin(f, [['AGENTS.md', near]])).files[0].status, 'present');
  failure(() => captureLegacyGuidance(f.root, pin(f, [['AGENTS.md', Buffer.concat([near, Buffer.from('A')])]])));
  const oid = f.blob('private detail');
  rmSync(join(f.root, '.git/objects', oid.slice(0, 2), oid.slice(2)));
  failure(() => captureLegacyGuidance(f.root, seed));
});
test('partial installations preserve complete upstream evidence and CI failures propagate', (t) => {
  const f = fixture(t);
  const commit = f.make([['CONTEXT.md', f.blob('context')]], { absent: '1.0.0' });
  const result = check(f, commit);
  assert.deepEqual(result.ci.payload.inventory.missing, ['absent.SHA256SUMS']);
  assert.equal(result.files[2].text, 'context');
  const badCi = f.make([], {}, [['ci', f.tree([
    ['suites.json', f.blob(Buffer.alloc(4 * 1024 * 1024, 65))],
  ]), '040000', 'tree']]);
  failure(() => captureLegacyGuidance(f.root, badCi));
  const badPayload = f.make([['bad.SHA256SUMS', f.blob('target'), '120000']]);
  failure(() => captureLegacyGuidance(f.root, badPayload));
});
