import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureGit, fixtureBlob } from './legacy-fixture-git.mjs';
import { compareSuite } from '../src/compare-suite.mjs';
import { previewSuite } from '../src/preview-suite.mjs';
import { captureLegacyCustom } from '../src/legacy-baseline.mjs';

const gate = { id: 'standards', required: true, os: 'any', timeout_min: 30,
  run: ['node .standards/check.mjs'] };
const custom = {
  schema: 'ci-local/1', os_required: 'any', setup: ['echo prepare', 'echo ready'],
  metadata: { retained: [1, { value: true }] },
  suites: [
    { id: 'install', required: true, run: ['echo install'] },
    { id: 'test', required: false, os: 'linux', paths: ['src/**'],
      if_exists: ['custom.txt'], run: ['echo first', 'echo second'] },
  ],
};

function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), 'compare-suite-fixture-'));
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

function check(f, before, after, action, status) {
  const files = snapshot(f.root);
  const expected = { action, status };
  assert.deepEqual(compareSuite(f.root, before, after), expected);
  assert.deepEqual(compareSuite(f.root, before, after), expected);
  assert.deepEqual(snapshot(f.root), files);
}

function prepared(f) {
  const before = f.pin(JSON.stringify(custom));
  return { before, manifest: previewSuite(f.root, before).manifest };
}

function reorder(value) {
  if (Array.isArray(value)) return value.map(reorder);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reorder(item)]));
  }
  return value;
}

test('matches insert and unchanged previews, ignoring formatting and object key order', (t) => {
  const f = fixture(t);
  const { before, manifest } = prepared(f);
  const after = f.pin(JSON.stringify(manifest));
  check(f, before, after, 'insert', 'matched');
  check(f, before, f.pin(JSON.stringify(reorder(manifest), null, 2) + '\r\n'), 'insert', 'matched');
  check(f, after, after, 'unchanged', 'matched');
  check(f, after, f.pin(JSON.stringify(reorder(manifest))), 'unchanged', 'matched');
  const executableBefore = f.pin(JSON.stringify(custom), '100755');
  check(f, executableBefore, f.pin(JSON.stringify(manifest), '100755'), 'insert', 'matched');
  check(f, before, before, 'insert', 'changed');
});

test('valid setup, command, order, host, path, requirement and custom metadata drift is changed', (t) => {
  const f = fixture(t);
  const { before, manifest } = prepared(f);
  const mutations = [
    (m) => { m.setup[0] = 'echo altered'; },
    (m) => { m.setup.reverse(); },
    (m) => { m.suites[2].run[0] = 'echo altered'; },
    (m) => { m.suites[2].run.reverse(); },
    (m) => { m.suites.reverse(); },
    (m) => { m.os_required = ['linux']; },
    (m) => { m.suites[2].os = 'windows'; },
    (m) => { m.suites[2].paths = ['lib/**']; },
    (m) => { m.suites[2].if_exists = ['another.txt']; },
    (m) => { m.suites[2].required = true; },
    (m) => { m.suites[1].required = false; },
    (m) => { m.suites[1].timeout_min = 31; },
    (m) => { m.metadata.retained.reverse(); },
  ];
  for (const mutate of mutations) {
    const changed = structuredClone(manifest);
    mutate(changed);
    const after = f.pin(JSON.stringify(changed));
    assert.equal(captureLegacyCustom(f.root, after, ['ci/suites.json']).guidance.ci.suites.status, 'declared');
    check(f, before, after, 'insert', 'changed');
  }
  check(f, before, f.pin(JSON.stringify(manifest), '100755'), 'insert', 'changed');
  check(f, f.pin(JSON.stringify(custom), '100755'), f.pin(JSON.stringify(manifest)), 'insert', 'changed');
});

test('invalid after declarations take review precedence over content and mode changes', (t) => {
  const f = fixture(t);
  const { before, manifest } = prepared(f);
  for (const [text, mode = '100755'] of [
    [undefined], ['{'], [JSON.stringify({ ...manifest, schema: 'future' })],
    [JSON.stringify({ ...manifest, suites: [...manifest.suites, gate] })],
    [JSON.stringify(manifest).replace('"required":true', '"required":false,"required":true')],
    [JSON.stringify(manifest).replace('"schema":', '"schema":"future","schema":')],
    [JSON.stringify(manifest), '120000'],
  ]) check(f, before, f.pin(text, mode), 'insert', 'review');
});

test('conflicting or undeclared baselines stay in review', (t) => {
  const f = fixture(t);
  const { manifest } = prepared(f);
  const after = f.pin(JSON.stringify(manifest));
  for (const text of [undefined, '{', JSON.stringify({ ...custom, schema: 'future' }),
    JSON.stringify({ ...custom, suites: [{ ...gate, required: false }] }),
    JSON.stringify({ ...custom, suites: [gate, gate] }),
    JSON.stringify(custom).replace('"required":true', '"required":false,"required":true'),
  ]) {
    const before = f.pin(text);
    check(f, before, after, 'review', 'review');
    check(f, before, f.pin('{'), 'review', 'review');
  }
});

test('HEAD, index and dirty working files do not affect pinned comparisons', (t) => {
  const f = fixture(t);
  const { before, manifest } = prepared(f);
  const after = f.pin(JSON.stringify(manifest));
  const newer = f.pin('{');
  f.git(['update-ref', 'HEAD', newer]);
  f.git(['read-tree', newer]);
  mkdirSync(join(f.root, 'ci'));
  writeFileSync(join(f.root, 'ci/suites.json'), 'private dirty text');
  writeFileSync(join(f.root, 'dirty'), 'untouched');
  check(f, before, after, 'insert', 'matched');
});

test('all capture failures throw fresh plain redacted errors, even after review previews', (t) => {
  const f = fixture(t);
  const { before } = prepared(f);
  const review = f.pin('{');
  const files = snapshot(f.root);
  let previous;
  const invalid = ['HEAD', '0'.repeat(40), 'private invalid commit', null, undefined, {}, 'a'.repeat(40)];
  const cases = invalid.flatMap((pin) => [[f.root, before, pin], [f.root, review, pin], [f.root, pin, before]]);
  cases.push(['private invalid root', before, before], [null, before, before]);
  for (const args of cases) {
    assert.throws(() => compareSuite(...args), (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to compare CI suite');
      assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
      assert.deepEqual(Object.getOwnPropertySymbols(error), []);
      assert.notEqual(error, previous);
      previous = error;
      return true;
    });
  }
  assert.deepEqual(snapshot(f.root), files);
});
