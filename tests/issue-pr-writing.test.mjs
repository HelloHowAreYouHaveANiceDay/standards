import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KIT_ROOT, tmpdir } from './helpers.mjs';
import { scaffold } from '../src/profiles/sdlc-docs/.standards/sdlc-docs/docs.mjs';
const std = path.join(KIT_ROOT, 'src/profiles/sdlc-docs/.standards/sdlc-docs');
const read = (p) => fs.readFileSync(p, 'utf8');

test('scaffold routes workers to a local, shipped writing guide', () => {
  const root = tmpdir('writing-');
  scaffold(root);
  const agents = read(path.join(root, 'AGENTS.md'));
  assert.match(agents, /Before writing an issue or PR, read `\.standards\/sdlc-docs\/writing\.md`/);
  const guide = read(path.join(std, 'writing.md'));
  assert.match(guide, /shortest sufficient handoff/);
  assert.ok(fs.existsSync(path.join(std, 'writing-examples.md')));
  for (const rel of ['.github/ISSUE_TEMPLATE/task.md', '.github/PULL_REQUEST_TEMPLATE.md']) {
    assert.ok(fs.existsSync(path.join(root, rel)), rel);
  }
  const issue = read(path.join(root, '.github/ISSUE_TEMPLATE/task.md'));
  for (const field of ['## Owned paths', '## Acceptance', 'Spec:']) assert.ok(issue.includes(field), field);
});

test('refresh reaches existing workers without replacing local templates or worker notes', () => {
  const root = tmpdir('writing-existing-');
  fs.mkdirSync(path.join(root, '.github'), { recursive: true });
  fs.writeFileSync(path.join(root, '.github/PULL_REQUEST_TEMPLATE.md'), 'Local review rule\n');
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Property instructions\n\nWorker note\n');
  scaffold(root);
  assert.match(read(path.join(root, 'AGENTS.md')), /Before writing an issue or PR/);
  assert.match(read(path.join(root, 'AGENTS.md')), /Worker note/);
  assert.equal(read(path.join(root, '.github/PULL_REQUEST_TEMPLATE.md')), 'Local review rule\n');
  const after = read(path.join(root, 'AGENTS.md'));
  scaffold(root);
  assert.equal(read(path.join(root, 'AGENTS.md')), after);
});

test('released profile delivers guide and templates through real sync plus scaffold', async () => {
  const { plan, apply, kitSource } = await import('../sync.mjs');
  const root = tmpdir('writing-release-');
  const manifest = { profiles: { base: '1.0.0', 'sdlc-docs': '1.2.0' } };
  const p = await plan(root, manifest, kitSource(KIT_ROOT));
  apply(root, p, manifest);
  const { pathToFileURL } = await import('node:url');
  const local = await import(pathToFileURL(path.join(root, '.standards/sdlc-docs/docs.mjs')).href);
  local.scaffold(root);
  assert.match(read(path.join(root, 'AGENTS.md')), /Before writing an issue or PR/);
  const guide = path.join(root, '.standards/sdlc-docs/writing.md');
  assert.equal(read(guide), read(path.join(std, 'writing.md')));
  assert.match(read(path.join(root, '.standards/sdlc-docs/RULES.md')), /\[writing\.md\]\(writing\.md\)/);
  assert.match(read(path.join(root, '.github/ISSUE_TEMPLATE/task.md')), /## Owned paths/);
  assert.match(read(path.join(root, '.github/PULL_REQUEST_TEMPLATE.md')), /## Verification/);
  const { verifyLocks } = await import(pathToFileURL(path.join(root, '.standards/check.mjs')).href);
  assert.deepEqual(verifyLocks(root).failures, []);
});
