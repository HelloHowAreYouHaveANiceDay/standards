import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { KIT_ROOT, tmpdir } from './helpers.mjs';

const source = path.join(KIT_ROOT, 'src/profiles/sdlc-docs/.standards/sdlc-docs');
const template = fs.readFileSync(path.join(source, 'templates/docs/specs/0000-template.md'), 'utf8');

test('source spec scaffold uses named checks and prose, not coded cross-reference chains', () => {
  assert.match(template, /\*\*Safe retry\*\* \[must\]/);
  assert.match(template, /descriptive heading links/);
  assert.match(template, /optional technical appendix/i);
  assert.doesNotMatch(template, /\b(?:D1|AC1|AC2|S1)\b|linear_project|Progress lives in Linear/);
});

for (const version of ['source', '1.0.0', '1.1.0']) {
  test(`${version}: readable and legacy specs pass; approval and open-question rules still bite`, async () => {
    const base = version === 'source' ? source : path.join(KIT_ROOT, `profiles/sdlc-docs/${version}/.standards/sdlc-docs`);
    const { check, scaffold } = await import(pathToFileURL(path.join(base, 'docs.mjs')).href);
    const root = tmpdir('readable-spec-');
    scaffold(root);
    const file = path.join(root, 'docs/specs/0001-retry.md');
    const put = (text) => fs.writeFileSync(file, text);
    const draft = template.replace(/^id:.*$/m, 'id: 0001');
    put(draft);
    assert.deepEqual(check(root), []);
    const approved = draft.replace(/^status:.*$/m, 'status: approved')
      .replace(/^approved:.*$/m, 'approved: libo 2026-12-04 https://example.com/approval')
      .replace(/^appetite:.*$/m, 'appetite: 40');
    put(approved);
    assert.deepEqual(check(root), []);
    put(approved.replace(/^approved:.*$/m, 'approved:'));
    assert.ok(check(root).some((x) => x.includes('R3 approved is empty')));
    put(approved.replace(/^appetite:.*$/m, 'appetite: 0'));
    assert.ok(check(root).some((x) => x.includes('R2 appetite')));
    put(approved.replace('## What you need to decide now', '## What you need to decide now\nChoose a transport.'));
    assert.ok(check(root).some((x) => x.includes('R5 section')));
    put(approved + '\n[NEEDS CLARIFICATION: transport]\n');
    assert.ok(check(root).some((x) => x.includes('R5 contains')));
    put(approved.replace(/## Decided[\s\S]*?## How it works/, '## Decided\n- D1 Reuse the ledger.\n\n## How it works') + '\n- AC1 [must] WHEN retried THE SYSTEM SHALL return the receipt.\n');
    assert.deepEqual(check(root), []);
  });
}
