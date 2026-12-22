import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scanner = fileURLToPath(new URL('../src/profiles/repo-privacy/.standards/repo-privacy/lint.mjs', import.meta.url));
test('the index, not the cleaned working copy, determines privacy findings', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'privacy-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd });
  git('init', '-q');
  const scan = (...args) => spawnSync(process.execPath, [scanner, ...args], { cwd, encoding: 'utf8' });
  const id = 'U0' + 'Q'.repeat(9);
  const stage = (path, content) => { writeFileSync(join(cwd, path), content); git('add', '--', path); };
  stage('report.md', id);
  writeFileSync(join(cwd, 'report.md'), 'safe');
  let result = scan();
  assert.match(result.stdout, /FAIL .*slack/);
  assert.equal(result.status, 1);
  assert.ok(!(result.stdout + result.stderr).includes(id));
  git('add', 'report.md');
  for (const [rule, text] of [
    ['email', 'synthetic' + '@gmail.com'], ['home', String.raw`C:\Users\SamplePerson\Work`],
    ['home', '/Users/' + 'SamplePerson/work'], ['account', JSON.stringify({ ownerId: '{12345678-1234-1234-1234-123456789abc}' })],
    ['profile', 'https://profiles.sports.' + 'yahoo.com/user/mock'],
  ]) {
    stage('capture.json', text);
    result = scan();
    assert.equal(result.status, 1, rule);
    assert.match(result.stdout, new RegExp(rule));
    assert.ok(!(result.stdout + result.stderr).includes('SamplePerson'));
  }
  stage('capture.json', '{"owner":"Manager 01","ownerId":"{00000000-0000-4000-8000-000000000001}","email":"person@example.org"}');
  if (process.platform !== 'win32') { symlinkSync('/dev/null', join(cwd, 'link')); git('add', 'link'); }
  assert.equal(scan().status, 0);
  stage('name.txt', 'Sample&#039;s Club 1234567');
  for (const [input, status] of [["sample’s club", 1], ['', 2], ['unrelated', 0], ['123456', 0], ['1234567', 1]]) {
    const check = spawnSync(process.execPath, [scanner, '--terms-stdin'], { input, cwd, encoding: 'utf8' });
    assert.equal(check.status, status);
    assert.doesNotMatch(check.stdout + check.stderr, /sample/i);
  }
  stage('renamed.bin', Buffer.from('SQLite format 3\0'));
  assert.match(scan().stdout, /database/);
  git('rm', '--cached', '-q', 'renamed.bin');
  stage(id + '.db.gz', Buffer.from([0, 1]));
  result = scan();
  assert.match(result.stdout, /database/);
  assert.match(result.stdout, /slack/);
  assert.ok(!(result.stdout + result.stderr).includes(id));
  assert.equal(result.status, 1);
});
test('backup destination must be explicitly private and match the requested repository', async () => {
  const { privateTarget } = await import('../src/profiles/repo-privacy/.standards/repo-privacy/private-target.mjs');
  const name = 'example/archive';
  const read = (visibility, nameWithOwner = name) => () => JSON.stringify({ visibility, nameWithOwner });
  assert.equal(privateTarget(name, read('PRIVATE')), name);
  for (const get of [read('PUBLIC'), read('INTERNAL'), read(undefined), read('PRIVATE', 'example/other'),
    () => 'invalid', () => { throw Error('sensitive'); }]) {
    assert.throws(() => privateTarget(name, get), /^Error: backup destination not verified private$/);
  }
  for (const invalid of ['', 'archive', 'a/b/c', '--help', 'example/..']) {
    assert.throws(() => privateTarget(invalid, read('PRIVATE', invalid)));
  }
});
