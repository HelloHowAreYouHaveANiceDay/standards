import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { KIT_ROOT, tmpdir, snapshot } from './helpers.mjs';
import { scaffold } from '../src/profiles/sdlc-docs/.standards/sdlc-docs/docs.mjs';
import { plan, apply, kitSource } from '../sync.mjs';

const std = path.join(KIT_ROOT, 'src/profiles/sdlc-docs/.standards/sdlc-docs');
const read = (p) => fs.readFileSync(p, 'utf8');
const guides = ['writing.md', 'testing.md'];
const assertNavigation = (root, policyDir) => {
  const references = [...read(path.join(root, 'AGENTS.md')).matchAll(/`([^`]+)`/g)].map(m => m[1]);
  const rules = read(path.join(policyDir, 'RULES.md'));
  const links = [...rules.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)].map(m => m[1]);
  for (const name of guides) {
    assert.ok(references.includes(`.standards/sdlc-docs/${name}`), `AGENTS must point to ${name}`);
    assert.ok(links.includes(name), `local policy must link ${name}`);
    assert.ok(read(path.join(policyDir, name)).trim(), `${name} must not be empty`);
    for (const [, target] of read(path.join(policyDir, name)).matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      if (!target.includes(':')) assert.ok(fs.existsSync(path.resolve(policyDir, target)), target);
    }
  }
};
const taskFields = ['## Why', '## Owned paths', '## Acceptance', '## Verification', '## Constraints', 'Spec:'];
// Anchored field lines in document order, ignoring HTML comments, so a missing or reordered section fails.
const issueFields = (text) => text.replace(/<!--[\s\S]*?-->/g, '').split('\n')
  .map(line => (line.match(/^(## [A-Za-z ]+?)\s*$/) || line.match(/^(Spec:)/) || [])[1]).filter(Boolean);
test('issue field extraction rejects reordered or comment-only sections', () => {
  const ok = taskFields.join('\n\n');
  assert.deepEqual(issueFields(ok), taskFields);
  const swapped = ok.replace('## Verification', '## TMP').replace('## Constraints', '## Verification').replace('## TMP', '## Constraints');
  assert.notDeepEqual(issueFields(swapped), taskFields);
  assert.notDeepEqual(issueFields(ok.replace('## Constraints', '<!-- ## Constraints -->')), taskFields);
});
const assertTemplates = (root) => {
  const issue = read(path.join(root, '.github/ISSUE_TEMPLATE/task.md'));
  assert.deepEqual(issueFields(issue), taskFields);
  assert.ok(read(path.join(root, '.github/PULL_REQUEST_TEMPLATE.md')).includes('## Verification'));
};

test('PR template orders why, review focus, then verification', () => {
  const pr = read(path.join(std, 'templates/.github/PULL_REQUEST_TEMPLATE.md')).replace(/<!--[\s\S]*?-->/g, '');
  assert.deepEqual(pr.split('\n').filter(line => line.startsWith('## ')), ['## Why and change', '## Review focus', '## Verification']);
});

const optionalTaskSections = ['## Settled before admission (review rules)', '## Out of scope (reviewer: do not block on these)'];
test('task template places optional review-rule sections between Acceptance and Verification', () => {
  const issue = read(path.join(std, 'templates/.github/ISSUE_TEMPLATE/task.md')).replace(/<!--[\s\S]*?-->/g, '');
  const at = (heading) => issue.split('\n').findIndex(line => line.trim() === heading);
  const [settled, outOfScope] = optionalTaskSections.map(at);
  assert.ok(settled > at('## Acceptance') && outOfScope > settled && at('## Verification') > outOfScope);
  // Parenthesised optional headings must not change the parser-read field order.
  assert.deepEqual(issueFields(issue), taskFields);
});

test('source scaffold supplies local guide navigation and parser-compatible templates', () => {
  const root = tmpdir('writing-source-');
  scaffold(root);
  assertNavigation(root, std);
  assertTemplates(root);
  const scope = read(path.join(std, 'RULES.md')).split('\n\n')[1];
  assert.ok(scope.trim() && scope.length <= 220, 'policy scope must fit the context index');
});

test('refresh preserves existing templates and repo notes, and is idempotent', () => {
  const root = tmpdir('writing-existing-');
  fs.mkdirSync(path.join(root, '.github/ISSUE_TEMPLATE'), { recursive: true });
  const existing = {
    'AGENTS.md': '# Property commands\n\nWorker note\n',
    '.github/ISSUE_TEMPLATE/task.md': 'Local issue fields\n',
    '.github/PULL_REQUEST_TEMPLATE.md': 'Local review rule\n',
  };
  for (const [file, text] of Object.entries(existing)) fs.writeFileSync(path.join(root, file), text);
  scaffold(root);
  assertNavigation(root, std);
  assert.ok(read(path.join(root, 'AGENTS.md')).startsWith(existing['AGENTS.md']));
  for (const file of Object.keys(existing).filter(f => f !== 'AGENTS.md')) assert.equal(read(path.join(root, file)), existing[file]);
  const after = snapshot(root);
  scaffold(root);
  assert.deepEqual(snapshot(root), after);
});

test('selected release delivers guides and templates through sync plus scaffold with valid locks', async () => {
  const root = tmpdir('writing-release-');
  const manifest = { profiles: { base: '1.0.1', 'sdlc-docs': '1.3.0' } };
  apply(root, await plan(root, manifest, kitSource(KIT_ROOT)), manifest);
  const localDir = path.join(root, '.standards/sdlc-docs');
  const local = await import(pathToFileURL(path.join(localDir, 'docs.mjs')).href);
  local.scaffold(root);
  assertNavigation(root, localDir);
  assertTemplates(root);
  const index = read(path.join(root, '.standards/CONTEXT.md'));
  assert.ok(index.includes('sdlc-docs@1.3.0') && index.includes('sdlc-docs/RULES.md'));
  const released = path.join(KIT_ROOT, 'profiles/sdlc-docs/1.3.0/.standards/sdlc-docs');
  for (const name of [...guides, 'writing-examples.md']) assert.equal(read(path.join(localDir, name)), read(path.join(released, name)));
  const { verifyLocks } = await import(pathToFileURL(path.join(root, '.standards/check.mjs')).href);
  assert.deepEqual(verifyLocks(root).failures, []);
});
