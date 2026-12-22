import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureLegacyGuidance, summarizeLegacy } from '../src/legacy-baseline.mjs';

const sha = (value) => createHash('sha256').update(value).digest('hex');
const always = ['custom-config-unverified', 'live-rules-unverified', 'release-unverified'];
const absent = ['guidance-missing', 'signers-missing', 'suites-missing'];
const guidance = ['AGENTS.md', 'CLAUDE.md', '.standards/CONTEXT.md', '.github/CODEOWNERS',
  'CODEOWNERS', 'docs/CODEOWNERS', '.github/PULL_REQUEST_TEMPLATE.md',
  'PULL_REQUEST_TEMPLATE.md', 'docs/PULL_REQUEST_TEMPLATE.md'];
const marker = 'PRIVATE-summary-marker';
const signer = 'person namespaces="ci-result@hhay" valid-before="20300101" ssh-ed25519 deliberately-not-a-key\n';
const suites = JSON.stringify({ schema: 'ci-local/1', os_required: 'any', suites: [
  { id: 'test', run: ['never execute'], required: false, os: 'linux', paths: ['**'] },
] });

// Build immutable commits directly; no checkout, index or repository configuration.
function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), 'legacy-summary-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' };
  const git = (args, input) => {
    const result = spawnSync('git', args, { cwd: root, env, input, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trimEnd();
  };
  git(['init', '--quiet', '--object-format=sha1']);
  const blob = (value) => git(['hash-object', '-w', '--stdin'], value);
  const pin = (records) => {
    const top = new Map();
    for (const [path, value, mode = '100644'] of records) {
      const parts = path.split('/');
      let dir = top;
      for (const part of parts.slice(0, -1)) {
        if (!dir.has(part)) dir.set(part, new Map());
        dir = dir.get(part);
      }
      dir.set(parts.at(-1), { oid: blob(value), mode });
    }
    const tree = (dir) => git(['mktree', '-z'], [...dir].map(([name, value]) =>
      value instanceof Map ? `040000 tree ${tree(value)}\t${name}\0`
        : `${value.mode} blob ${value.oid}\t${name}\0`).join(''));
    return git(['commit-tree', tree(top)], 'fixture\n');
  };
  return { root, blob, pin };
}
const manifest = (profiles = { base: '1.1.0' }) => ['.standards.json', JSON.stringify({ profiles })];
const lock = (path, value = marker) => `${sha(value)}  ${path}\n`;
function check(f, commit, codes) {
  // Assertions use real nested capture evidence, never fabricated capture objects.
  const capture = captureLegacyGuidance(f.root, commit);
  const expected = { status: 'review', reasons: [...always, ...codes].sort() };
  const result = summarizeLegacy(f.root, commit);
  assert.deepEqual(result, expected);
  assert.equal(new Set(result.reasons).size, result.reasons.length);
  const serialized = JSON.stringify(result);
  for (const privateValue of [marker, f.root, commit,
    capture.ci.payload.inventory.baseline.manifestOid, sha(marker)]) {
    if (privateValue) assert.equal(serialized.includes(privateValue), false);
  }
  result.reasons.push('mutated');
  assert.deepEqual(summarizeLegacy(f.root, commit), expected);
  return capture;
}

test('vendored-only matching payload remains partial and needs review', (t) => {
  const f = fixture(t);
  const commit = f.pin([['.standards/base.SHA256SUMS', lock('.standards/private')],
    ['.standards/private', marker]]);
  const capture = check(f, commit, [...absent, 'manifest-missing', 'mapping-review', 'lock-unexpected']);
  assert.equal(capture.ci.payload.claims[0].status, 'match');
  writeFileSync(join(f.root, '.standards.json'), 'dirty private manifest');
  check(f, commit, [...absent, 'manifest-missing', 'mapping-review', 'lock-unexpected']);
});

test('mapped clean fixture still has the three unverified reasons', (t) => {
  const f = fixture(t);
  const payloads = [...guidance.map((path) => [path, marker]),
    ['.standards/ci-local/allowed_signers.org', signer], ['ci/suites.json', suites]];
  const commit = f.pin([manifest(), ...payloads,
    ['.standards/base.SHA256SUMS', payloads.map(([path, value]) => lock(path, value)).join('')]]);
  const capture = check(f, commit, []);
  assert.equal(capture.ci.payload.inventory.baseline.plan.status, 'mapped');
  assert.equal(capture.ci.suites.status, 'declared');
  assert.equal(capture.ci.signers.status, 'declared');
});

test('both absent and manifest-only accumulate observations without suppression', (t) => {
  const f = fixture(t);
  check(f, f.pin([]), [...absent, 'manifest-missing', 'vendor-missing']);
  check(f, f.pin([manifest()]), [...absent, 'vendor-missing', 'mapping-review', 'lock-missing']);
});

test('simultaneous discrepancies and repeated categories accumulate once and redact private evidence', (t) => {
  const f = fixture(t);
  const claims = ['changed', 'changed-again', 'missing', 'missing-again', 'link', 'link-again']
    .map((name) => lock(`.standards/${name}`)).join('');
  const commit = f.pin([manifest({ base: '1.0.0', unknown: '1.2.3', [marker]: '1.2.3' }),
    ['.standards/base.SHA256SUMS', claims], ['.standards/extra.SHA256SUMS', claims],
    ['.standards/generated.SHA256SUMS', marker], ['.standards/other.SHA256SUMS', marker],
    ['.standards/changed', 'different'], ['.standards/changed-again', 'different'],
    ['.standards/link', marker, '120000'], ['.standards/link-again', marker, '120000'],
    ['.standards/unclaimed', marker], ['.standards/unclaimed-again', marker],
    ['ci/suites.json', marker], ['.standards/ci-local/allowed_signers.org', marker],
    ['AGENTS.md', marker, '120000'], ['CLAUDE.md', marker, '120000'],
    ['CODEOWNERS', '\0' + marker], ['docs/CODEOWNERS', '\0' + marker]]);
  const capture = check(f, commit, ['mapping-review', 'lock-missing', 'lock-unexpected', 'lock-malformed',
    'payload-conflict', 'payload-changed', 'payload-missing', 'payload-wrong-type', 'payload-unclaimed',
    'suites-malformed', 'signers-malformed', 'guidance-missing', 'guidance-malformed', 'guidance-wrong-type']);
  assert.equal(capture.ci.payload.inventory.locks.find((item) => item.kind === 'generated').entries, null);
});

test('malformed generated lock is reported independently of unexpected locks', (t) => {
  const f = fixture(t);
  check(f, f.pin([manifest(), ['.standards/base.SHA256SUMS', lock('AGENTS.md')],
    ['AGENTS.md', marker], ['.standards/generated.SHA256SUMS', marker]]),
  [...absent, 'lock-malformed']);
});

test('unsupported and wrong-type CI retain existing status vocabulary', (t) => {
  const f = fixture(t);
  check(f, f.pin([['ci/suites.json', '{"schema":"future"}'],
    ['.standards/ci-local/allowed_signers.org', marker, '120000']]),
  ['manifest-missing', 'mapping-review', 'payload-unclaimed', 'guidance-missing',
    'suites-unsupported', 'signers-wrong-type']);
  check(f, f.pin([['ci', marker, '120000']]),
  ['manifest-missing', 'vendor-missing', 'guidance-missing', 'signers-missing', 'suites-wrong-type']);
});

test('upstream failures expose only a fresh generic error without cause or partial output', (t) => {
  const f = fixture(t);
  const badVendor = f.pin([['.standards', marker]]);
  const oversized = f.pin([['AGENTS.md', marker.repeat(200000)]]);
  let previous;
  for (const [root, commit] of [[f.root, badVendor], [f.root, oversized], [f.root, '0'.repeat(40)],
    [f.root, f.blob(marker)], [f.root, marker], [marker, badVendor], [f.root, badVendor]]) {
    assert.throws(() => summarizeLegacy(root, commit), (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to summarize legacy baseline');
      assert.deepEqual(Object.getOwnPropertyNames(error).sort(), ['message', 'stack']);
      assert.notEqual(error, previous);
      assert.equal(String(error).includes(marker), false);
      previous = error;
      return true;
    });
  }
});
