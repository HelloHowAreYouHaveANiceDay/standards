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
