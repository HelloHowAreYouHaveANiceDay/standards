import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KIT_ROOT, tmpdir } from './helpers.mjs';
import { scaffold } from '../src/profiles/sdlc-docs/.standards/sdlc-docs/docs.mjs';
const std = path.join(KIT_ROOT, 'src/profiles/sdlc-docs/.standards/sdlc-docs');
const read = (p) => fs.readFileSync(p, 'utf8');
const assertHeadlessBoundaries = (agents) => {
  assert.match(agents, /WHAT is not:[\s\S]*headless factory workers report the block through supported result fields to the coordinator/);
  assert.match(agents, /Discovered work[^\n]*headless factory workers return the finding through supported result fields to the coordinator/);
};
const assertTaskPlaceholders = (issue) => {
  assert.match(issue, /- path\/to\/owned-file/);
  assert.match(issue, /- \[ \] Describe an observable outcome or failure-case check\./);
  assert.doesNotMatch(issue, /[\t ]+$/m);
};

test('source SDLC scope exposes drafting and handoff triggers within the index budget', () => {
  const scope = read(path.join(std, 'RULES.md')).split('\n\n')[1];
  assert.ok(scope.length <= 220, `scope is ${scope.length} characters`);
  assert.match(scope, /^Read before drafting an issue, PR or factory handoff/);
  assert.match(scope, /implementing.*reviewing.*testing.*spec.*docs of record.*scope\/architecture/);
});

test('scaffold routes workers to a local, shipped writing guide', () => {
  const root = tmpdir('writing-');
  scaffold(root);
  const agents = read(path.join(root, 'AGENTS.md'));
  assert.match(agents, /Before writing an issue or PR, read `\.standards\/sdlc-docs\/writing\.md`/);
  assertHeadlessBoundaries(agents);
  const guide = read(path.join(std, 'writing.md'));
  assert.match(guide, /shortest sufficient handoff/);
  assert.ok(fs.existsSync(path.join(std, 'writing-examples.md')));
  for (const rel of ['.github/ISSUE_TEMPLATE/task.md', '.github/PULL_REQUEST_TEMPLATE.md']) {
    assert.ok(fs.existsSync(path.join(root, rel)), rel);
  }
  const issue = read(path.join(root, '.github/ISSUE_TEMPLATE/task.md'));
  assertTaskPlaceholders(issue);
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
  const manifest = { profiles: { base: '1.0.1', 'sdlc-docs': '1.2.3' } };
  const p = await plan(root, manifest, kitSource(KIT_ROOT));
  apply(root, p, manifest);
  const { pathToFileURL } = await import('node:url');
  const local = await import(pathToFileURL(path.join(root, '.standards/sdlc-docs/docs.mjs')).href);
  local.scaffold(root);
  assert.match(read(path.join(root, 'AGENTS.md')), /Before writing an issue or PR/);
  assertHeadlessBoundaries(read(path.join(root, 'AGENTS.md')));
  assertTaskPlaceholders(read(path.join(root, '.github/ISSUE_TEMPLATE/task.md')));
  const index = read(path.join(root, '.standards/CONTEXT.md'));
  assert.match(index, /Read before drafting an issue, PR or factory handoff/);
  const guide = path.join(root, '.standards/sdlc-docs/writing.md');
  assert.equal(read(guide), read(path.join(std, 'writing.md')));
  const testing = path.join(root, '.standards/sdlc-docs/testing.md');
  assert.equal(read(testing), read(path.join(std, 'testing.md')));
  assert.match(read(path.join(root, 'AGENTS.md')), /Before implementation or review, read `\.standards\/sdlc-docs\/testing\.md`/);
  assert.match(index, /reviewing\/testing/);
  for (const name of ['writing.md', 'testing.md']) {
    const text = read(path.join(root, '.standards/sdlc-docs', name));
    for (const [, rel] of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      if (!rel.includes(':')) assert.ok(fs.existsSync(path.resolve(path.dirname(testing), rel)), rel);
    }
  }
  assert.match(read(path.join(root, '.standards/sdlc-docs/RULES.md')), /\[writing\.md\]\(writing\.md\)/);
  assert.match(read(path.join(root, '.github/ISSUE_TEMPLATE/task.md')), /## Owned paths/);
  assert.match(read(path.join(root, '.github/PULL_REQUEST_TEMPLATE.md')), /## Verification/);
  const { verifyLocks } = await import(pathToFileURL(path.join(root, '.standards/check.mjs')).href);
  assert.deepEqual(verifyLocks(root).failures, []);
});
