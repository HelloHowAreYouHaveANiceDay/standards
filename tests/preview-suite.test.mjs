import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { previewSuite } from '../src/preview-suite.mjs';

const sha = (text) => text === undefined ? null : createHash('sha256').update(text).digest('hex');
const gate = { id: 'standards', required: true, os: 'any', timeout_min: 30,
  run: ['node .standards/check.mjs'] };
const suite = (id) => ({ id, required: false, run: [`echo ${id}`] });
const custom = {
  schema: 'ci-local/1', os_required: 'any', setup: ['echo prepare'],
  metadata: { retained: [1, { value: true }] },
  suites: [suite('sync'), suite('custom'), suite('install'), {
    ...suite('test'), os: 'linux', paths: ['src/**'], if_exists: ['custom.txt'],
    run: ['node ci/custom-wrapper.mjs'], custom: { nested: ['retained'] },
  }],
};

function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), 'preview-suite-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  const git = (args, input) => fixtureGit(args, { cwd: root, env, input,
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  git(['init', '--quiet', '--object-format=sha1']);
  const blob = (text) => fixtureBlob(root, git, text);
  const tree = (entries) => git(['mktree', '-z'], Buffer.concat(entries.flatMap(
    ([name, oid, mode = '100644', type = 'blob']) => [
      Buffer.from(`${mode} ${type} ${oid}\t${name}`), Buffer.from([0]),
    ])));
  const pin = (text, mode = '100644') => {
    const entries = text === undefined ? [] : [
      ['ci', tree([['suites.json', blob(text), mode]]), '040000', 'tree'],
    ];
    return git(['commit-tree', tree(entries)], 'fixture\n');
  };
  return { root, git, pin };
}

function snapshot(root) {
  const files = {};
  function visit(directory, prefix = '') {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) visit(join(directory, entry.name), name + '/');
      else files[name] = readFileSync(join(directory, entry.name)).toString('base64');
    }
  }
  visit(root);
  return files;
}

function check(f, commit, expected) {
  const before = snapshot(f.root);
  const result = previewSuite(f.root, commit);
  assert.deepEqual(result, expected);
  assert.deepEqual(previewSuite(f.root, commit), expected);
  assert.deepEqual(snapshot(f.root), before);
  return result;
}

test('inserts after the last install or sync, preserving custom declarations and pinned bytes', (t) => {
  const f = fixture(t);
  for (const input of [custom, { ...custom, suites: [custom.suites[3]] }]) {
    const text = JSON.stringify(input, null, 2).replaceAll('\n', '\r\n') + '\r\n';
    const commit = f.pin(text);
    const manifest = structuredClone(input);
    const index = input === custom ? 3 : 0;
    manifest.suites.splice(index, 0, gate);
    const expected = { action: 'insert', reason: null, beforeSha256: sha(text), index, manifest };
    const result = check(f, commit, expected);
    result.manifest.suites[0].run.push('mutated');
    check(f, commit, expected);
  }
});

test('preserves an exact existing gate at its current position', (t) => {
  const f = fixture(t);
  for (const index of [0, 2, 4]) {
    const manifest = structuredClone(custom);
    manifest.suites.splice(index, 0, Object.fromEntries(Object.entries(gate).reverse()));
    const text = JSON.stringify(manifest);
    check(f, f.pin(text), {
      action: 'unchanged', reason: null, beforeSha256: sha(text), index, manifest,
    });
  }
});

test('declared custom gates and reserved commands require conflict review', (t) => {
  const f = fixture(t);
  const manifests = [
    { ...custom, suites: [{ ...gate, required: false }] },
    { ...custom, suites: [suite('standards-gate')] },
    { ...custom, suites: [{ ...suite('custom'), run: ['node .standards/check.mjs --custom'] }] },
    { ...custom, setup: ['node .standards/check.mjs'] },
  ];
  for (const manifest of manifests) {
    const text = JSON.stringify(manifest);
    check(f, f.pin(text), { action: 'review', reason: 'conflict',
      beforeSha256: sha(text), index: null, manifest: null });
  }
});

test('missing, duplicate-key, unsupported, malformed and symlink declarations are undeclared', (t) => {
  const f = fixture(t);
  for (const [text, mode = '100644', hash = sha(text)] of [
    [undefined],
    ['{"schema":"ci-local/1","suites":[{"id":"test","run":["echo test"],"required":true,"required":false}]}'],
    [JSON.stringify({ ...custom, schema: 'future' })],
    ['{'],
    [JSON.stringify(custom), '120000', null],
  ]) {
    check(f, f.pin(text, mode), { action: 'review', reason: 'undeclared',
      beforeSha256: hash, index: null, manifest: null });
  }
});

test('uses the pinned declaration when HEAD, index and dirty working files differ', (t) => {
  const f = fixture(t);
  const text = JSON.stringify(custom);
  const commit = f.pin(text);
  const newer = f.pin('{"schema":"future"}');
  f.git(['update-ref', 'HEAD', newer]);
  f.git(['read-tree', newer]);
  mkdirSync(join(f.root, 'ci'));
  writeFileSync(join(f.root, 'ci/suites.json'), JSON.stringify({ ...custom, suites: [gate] }));
  writeFileSync(join(f.root, 'dirty'), 'untouched');
  const manifest = structuredClone(custom);
  manifest.suites.splice(3, 0, gate);
  check(f, commit, { action: 'insert', reason: null, beforeSha256: sha(text), index: 3, manifest });
});

test('capture failures throw fresh redacted plain errors without editing the checkout', (t) => {
  const f = fixture(t);
  f.pin(JSON.stringify(custom));
  const before = snapshot(f.root);
  let previous;
  for (const commit of ['HEAD', '0'.repeat(40), 'private invalid commit', null, '0'.repeat(40)]) {
    assert.throws(() => previewSuite(f.root, commit), (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to preview CI suite');
      assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
      assert.notEqual(error, previous);
      previous = error;
      return true;
    });
  }
  assert.deepEqual(snapshot(f.root), before);
});
