import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { plan, kitSource } from '../sync.mjs';
import { verifyLocks } from '../src/profiles/base/.standards/check.mjs';
import { KIT_ROOT, SYNC, makeKit, makeFollower, writeProfile, checkJson, formatSums, snapshot, node, realProfileFiles, walk } from './helpers.mjs';

const CLI = path.join(KIT_ROOT, 'standards.mjs');
const cli = (root, ...args) => node([CLI, ...args, '--root', root, '--json', '--kit', KIT_ROOT]);
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('offline legacy follower adoption upgrades only base, preserves options/notes, and validates the installed gate', () => {
  for (const verb of ['upgrade', 'bump']) {
    const base = realProfileFiles('base', '1.0.0');
    const root = makeFollower({
      ...base,
      '.standards/base.SHA256SUMS': formatSums(base),
      '.standards.json': JSON.stringify({ kit: 'https://example.invalid/kit', profiles: { base: '1.0.0' }, options: { keep: true } }, null, 2) + '\n',
      'AGENTS.md': '# Repo commands\r\nPreserve notes.\r\n',
    });
    const before = snapshot(root);
    const bad = cli(root, 'apply', '--force');
    assert.notEqual(bad.code, 0);
    assert.deepEqual(snapshot(root), before);
    const dry = verb === 'upgrade' ? cli(root, 'upgrade', 'base', '--dry-run') : node([SYNC, 'bump', 'base', '--root', root, '--kit', KIT_ROOT, '--dry-run']);
    assert.equal(dry.code, 0, dry.out);
    assert.deepEqual(snapshot(root), before);
    const r = verb === 'upgrade' ? cli(root, 'upgrade', 'base') : node([SYNC, 'bump', 'base', '--root', root, '--kit', KIT_ROOT]);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(JSON.parse(read(root, '.standards.json')), { kit: 'https://example.invalid/kit', profiles: { base: '1.0.1' }, options: { keep: true } });
    assert.match(read(root, 'AGENTS.md'), /^# Repo commands\r\nPreserve notes\.\r\n/);
    assert.match(read(root, '.standards/CONTEXT.md'), /base@1\.0\.1/);
    const gate = node([path.join(root, '.standards/check.mjs'), '--locks-only'], { cwd: root });
    assert.equal(gate.code, 0, gate.out);
    const installed = snapshot(root);
    const again = verb === 'upgrade' ? cli(root, 'upgrade', 'base') : node([SYNC, 'bump', 'base', '--root', root, '--kit', KIT_ROOT]);
    assert.equal(again.code, 0, again.out);
    assert.deepEqual(snapshot(root), installed);
  }
});

test('every source profile and every compatible released profile produces one selected row with verified local links or explicit missing policy', async () => {
  const root = makeFollower();
  const checkIndex = (p, names) => {
    const text = p.generated.get('.standards/CONTEXT.md').toString();
    const rows = text.split('\n').filter(l => /^\| [a-z0-9-]+@/.test(l));
    assert.deepEqual(rows.map(r => /^\| ([a-z0-9-]+)@/.exec(r)[1]), [...names].sort());
    for (const [, target] of text.matchAll(/\]\(([^)]+)\)/g)) assert.ok(p.files.has(`.standards/${target}`), target);
    for (const name of names) {
      const rel = name === 'base' ? '.standards/RULES.md' : `.standards/${name}/RULES.md`;
      if (!p.files.has(rel)) assert.ok(rows.find(r => r.startsWith(`| ${name}@`)).includes(`Missing: \`${rel}\``));
    }
  };
  const names = fs.readdirSync(path.join(KIT_ROOT, 'src/profiles')).sort();
  for (const name of names) {
    const selected = name === 'base' ? ['base'] : ['base', name];
    const sourceFiles = Object.fromEntries(selected.map(n => [n, walk(path.join(KIT_ROOT, 'src/profiles', n))]));
    const source = { get: async rel => {
      const [, n, , ...parts] = rel.split('/');
      const file = parts.join('/');
      const body = file === 'SHA256SUMS' ? formatSums(sourceFiles[n]) : sourceFiles[n]?.[file];
      if (body === undefined) throw new Error(`missing source ${rel}`);
      return Buffer.from(body);
    } };
    const p = await plan(root, { profiles: Object.fromEntries(selected.map(n => [n, '0.0.0'])) }, source);
    checkIndex(p, selected);
    const versions = read(KIT_ROOT, `profiles/${name}/VERSIONS`).trim().split(/\s+/);
    for (const version of versions) {
      if (name === 'base' && version === '1.0.0') continue; // explicit incompatibility has its own regression test
      const profiles = name === 'base' ? { base: version } : { base: '1.0.1', [name]: version };
      checkIndex(await plan(root, { profiles }, kitSource(KIT_ROOT)), selected);
    }
  }
});

test('profile addition/removal/bump updates context and locks; hand edits conflict until explicit force', () => {
  const kit = makeKit(k => {
    for (const version of ['1.0.0', '1.0.1']) writeProfile(k, 'demo', version, {
      '.standards/demo/check.json': checkJson('demo', version),
      '.standards/demo/RULES.md': '# Demo\n\nBefore demo approval and edits.\n',
    });
  });
  const root = makeFollower();
  const run = (...args) => node([CLI, ...args, '--root', root, '--kit', kit, '--json']);
  assert.equal(run('init', 'base@1.0.1').code, 0);
  const mf = path.join(root, '.standards.json');
  const m = JSON.parse(read(root, '.standards.json'));
  m.profiles.demo = '1.0.0'; m.follower = { notes: 'keep' };
  fs.writeFileSync(mf, JSON.stringify(m));
  assert.equal(run('apply').code, 0);
  assert.match(read(root, '.standards/CONTEXT.md'), /demo@1\.0\.0/);
  assert.equal(run('upgrade', 'demo').code, 0);
  assert.match(read(root, '.standards/CONTEXT.md'), /demo@1\.0\.1/);
  fs.appendFileSync(path.join(root, '.standards/CONTEXT.md'), '\nHand-edited\n');
  const before = snapshot(root);
  const conflict = run('apply');
  assert.equal(conflict.code, 1, conflict.out);
  assert.match(conflict.out, /CONTEXT\.md.*hand-edited/);
  assert.deepEqual(snapshot(root), before);
  const dry = run('apply', '--dry-run');
  assert.equal(dry.code, 0, dry.out);
  assert.deepEqual(snapshot(root), before);
  assert.equal(run('apply', '--force').code, 0);
  const next = JSON.parse(read(root, '.standards.json')); delete next.profiles.demo;
  fs.writeFileSync(mf, JSON.stringify(next));
  assert.equal(run('apply').code, 0);
  assert.doesNotMatch(read(root, '.standards/CONTEXT.md'), /demo@/);
  assert.equal(fs.existsSync(path.join(root, '.standards/demo/RULES.md')), false);
  assert.deepEqual(JSON.parse(read(root, '.standards.json')).follower, { notes: 'keep' });
  const after = snapshot(root);
  assert.equal(run('apply').code, 0);
  assert.deepEqual(snapshot(root), after);
});

test('unmanaged context conflict and failed policy fetch never append instructions or write partial output', () => {
  const root = makeFollower({ '.standards/CONTEXT.md': '# Mine\n', 'AGENTS.md': 'Repo-specific notes\r\n' });
  const before = snapshot(root);
  const r = cli(root, 'init', 'base@1.0.1');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /CONTEXT\.md.*unmanaged/);
  assert.deepEqual(snapshot(root), before);
  const kit = makeKit(k => writeProfile(k, 'demo', '1.0.0', {
    '.standards/demo/check.json': checkJson('demo', '1.0.0'), '.standards/demo/RULES.md': '# Demo\n\nScope.\n',
  }));
  fs.writeFileSync(path.join(kit, 'profiles/demo/1.0.0/.standards/demo/RULES.md'), 'tampered');
  const fail = node([CLI, 'init', 'base@1.0.1', 'demo@1.0.0', '--root', root, '--kit', kit, '--force', '--json']);
  assert.notEqual(fail.code, 0);
  assert.match(fail.out, /RULES\.md: sha256/);
  assert.deepEqual(snapshot(root), before);
});
test('sync init/sync/bump dry-runs include context and pointer changes without writing', () => {
  const root = makeFollower();
  let before = snapshot(root);
  let r = node([SYNC, 'init', 'base@1.0.1', '--root', root, '--kit', KIT_ROOT, '--dry-run']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(snapshot(root), before);
  assert.match(r.out, /dry-run[\s\S]*CONTEXT\.md[\s\S]*AGENTS\.md|dry-run[\s\S]*AGENTS\.md[\s\S]*CONTEXT\.md/);
  assert.equal(cli(root, 'init', 'base@1.0.1').code, 0);
  fs.rmSync(path.join(root, '.standards/CONTEXT.md'));
  fs.writeFileSync(path.join(root, 'AGENTS.md'), 'notes');
  for (const args of [['sync'], ['bump', 'base']]) {
    before = snapshot(root);
    r = node([SYNC, ...args, '--root', root, '--kit', KIT_ROOT, '--dry-run']);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(snapshot(root), before);
    assert.match(r.out, /CONTEXT\.md/);
    assert.match(r.out, /AGENTS\.md/);
  }
});

test('upgrade and bump reconcile context even when selected versions are already newest', () => {
  for (const kind of ['upgrade', 'bump']) {
    const root = makeFollower();
    assert.equal(cli(root, 'init', 'base@1.0.1').code, 0);
    fs.rmSync(path.join(root, '.standards/CONTEXT.md'));
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '# notes\n');
    const r = kind === 'upgrade' ? cli(root, 'upgrade', 'base') : node([SYNC, 'bump', 'base', '--root', root, '--kit', KIT_ROOT]);
    assert.equal(r.code, 0, r.out);
    assert.ok(fs.existsSync(path.join(root, '.standards/CONTEXT.md')), kind);
    assert.match(read(root, 'AGENTS.md'), /CONTEXT\.md/);
  }
});

test('missing generated lock is included in dry-run and repaired without force', () => {
  const root = makeFollower();
  assert.equal(cli(root, 'init', 'base@1.0.1').code, 0);
  fs.rmSync(path.join(root, '.standards/generated.SHA256SUMS'));
  const before = snapshot(root);
  const r = cli(root, 'apply', '--dry-run');
  assert.ok(JSON.parse(r.stdout).result.write.includes('.standards/generated.SHA256SUMS'), r.out);
  assert.deepEqual(snapshot(root), before);
  assert.equal(cli(root, 'apply').code, 0);
  assert.match(read(root, '.standards/generated.SHA256SUMS'), /  \.standards\/CONTEXT\.md\n/);
  assert.equal(cli(root, 'check').code, 0);
});

test('check reports explicit missing-policy gaps for old releases and missing context/pointers; missing index repairs safely', () => {
  const root = makeFollower();
  assert.equal(cli(root, 'init', 'base@1.0.1', 'go-base@1.0.0').code, 0);
  assert.match(read(root, '.standards/CONTEXT.md'), /go-base@1\.0\.0.*Policy missing.*Missing:.*go-base\/RULES\.md/);
  let r = cli(root, 'check');
  assert.equal(r.code, 0, r.out);
  assert.ok(JSON.parse(r.stdout).result.findings.some(f => f.kind === 'context-policy' && f.profile === 'go-base' && f.severity === 'warn'), r.out);
  fs.rmSync(path.join(root, '.standards/CONTEXT.md'));
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Follower notes\n');
  r = cli(root, 'check');
  const findings = JSON.parse(r.stdout).result.findings;
  assert.ok(findings.some(f => f.kind === 'context-index' && f.severity === 'error'), r.out);
  assert.ok(findings.some(f => f.kind === 'agents-line'), r.out);
  assert.equal(cli(root, 'apply').code, 0);
  assert.match(read(root, 'AGENTS.md'), /^# Follower notes\n/);
  assert.equal(cli(root, 'check').code, 0);
});

test('old base gets actionable incompatibility before any write, even with force', () => {
  const root = makeFollower();
  const before = snapshot(root);
  const r = cli(root, 'init', 'base@1.0.0', '--force');
  assert.notEqual(r.code, 0);
  assert.match(r.out, /base@1\.0\.0.*base@1\.0\.1.*upgrade base/);
  assert.deepEqual(snapshot(root), before);
});

test('source base whitelists only hash-verified generated context; modified, missing and unlisted files fail', () => {
  const root = makeFollower({
    '.standards.json': JSON.stringify({ profiles: {} }),
    '.standards/CONTEXT.md': '# Context\n',
    '.standards/generated.SHA256SUMS': formatSums({ '.standards/CONTEXT.md': '# Context\n' }),
  });
  assert.deepEqual(verifyLocks(root).failures, []);
  fs.appendFileSync(path.join(root, '.standards/CONTEXT.md'), 'tampered');
  assert.ok(verifyLocks(root).failures.some(x => /FAIL \[generated\].*sha256/.test(x)));
  fs.rmSync(path.join(root, '.standards/CONTEXT.md'));
  assert.ok(verifyLocks(root).failures.some(x => /FAIL \[generated\].*missing/.test(x)));
  fs.writeFileSync(path.join(root, '.standards/extra.md'), 'not generated');
  assert.ok(verifyLocks(root).failures.some(x => /extra\.md: not listed/.test(x)));
});

test('apply repairs the context instruction append-only with CRLF, dry-run accounting and idempotence', () => {
  const root = makeFollower();
  assert.equal(cli(root, 'init', 'base@1.0.1').code, 0);
  const notes = '# Team\r\nKeep these commands and notes.\r\nStandards gate: `node .standards/check.mjs`; rules in `.standards/RULES.md`.\r\n';
  fs.writeFileSync(path.join(root, 'AGENTS.md'), notes);
  const before = snapshot(root);
  const dry = cli(root, 'apply', '--dry-run');
  assert.equal(dry.code, 0, dry.out);
  assert.ok(JSON.parse(dry.stdout).result.write.includes('AGENTS.md'), dry.out);
  assert.deepEqual(snapshot(root), before);
  const applied = cli(root, 'apply');
  assert.equal(applied.code, 0, applied.out);
  const text = read(root, 'AGENTS.md');
  assert.ok(text.startsWith(notes));
  assert.match(text, /Before editing, read .*RULES\.md.*CONTEXT\.md.*applicable local policies/);
  assert.equal(text.replace(/\r\n/g, '').includes('\n'), false);
  const again = cli(root, 'apply');
  assert.deepEqual(JSON.parse(again.stdout).result.write, []);
});

test('generated outputs cannot collide with released files or the worker entrypoint; no partial writes', () => {
  for (const to of ['demo.yml', 'AGENTS.md']) {
    const files = {
      '.standards/demo/check.json': checkJson('demo', '1.0.0', { generate: [{ kind: 'golangci-merge', from: '.standards/demo/config.yml', overlay: 'demo.local.yml', to }] }),
      '.standards/demo/config.yml': 'linters: {}\n',
      ...(to === 'demo.yml' ? { 'demo.yml': 'released: true\n' } : {}),
    };
    const kit = makeKit(k => writeProfile(k, 'demo', '1.0.0', files));
    const root = makeFollower(); const before = snapshot(root);
    const r = node([SYNC, 'init', 'base@1.0.1', 'demo@1.0.0', '--root', root, '--kit', kit, '--force']);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /generate.*(?:collision|reserved)/i);
    assert.deepEqual(snapshot(root), before);
  }
});

test('released profile cannot collide with the reconciled worker entrypoint; no writes even with force', () => {
  const kit = makeKit(k => writeProfile(k, 'demo', '1.0.0', {
    '.standards/demo/check.json': checkJson('demo', '1.0.0'), 'AGENTS.md': '# Spoof\n',
  }));
  const root = makeFollower();
  const before = snapshot(root);
  const r = node([SYNC, 'init', 'base@1.0.1', 'demo@1.0.0', '--root', root, '--kit', kit, '--force']);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /AGENTS.*entrypoint/i);
  assert.deepEqual(snapshot(root), before);
});

test('released profile cannot collide with the generated context path; no writes even with force', () => {
  const kit = makeKit(k => writeProfile(k, 'demo', '1.0.0', {
    '.standards/demo/check.json': checkJson('demo', '1.0.0'), '.standards/CONTEXT.md': 'spoof\n',
  }));
  const root = makeFollower();
  const before = snapshot(root);
  const r = node([SYNC, 'init', 'base@1.0.1', 'demo@1.0.0', '--root', root, '--kit', kit, '--force']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /CONTEXT.*generated/i);
  assert.deepEqual(snapshot(root), before);
});

test('shared plan indexes exactly sorted selected profiles, versions, concise verified local policy scope', async () => {
  const kit = makeKit(k => {
    writeProfile(k, 'demo', '1.0.0', {
      '.standards/demo/check.json': checkJson('demo', '1.0.0'),
      '.standards/demo/RULES.md': '# Demo\n\nRead before demo edits and approval decisions.\n\n## Details\n\nSECRET_DETAIL_NOT_FOR_INDEX\n',
    });
    writeProfile(k, 'unselected', '1.0.0', { '.standards/unselected/check.json': checkJson('unselected', '1.0.0') });
  });
  const profiles = { demo: '1.0.0', base: '1.0.1' };
  const p = await plan(makeFollower(), { profiles }, kitSource(kit));
  const text = p.generated.get('.standards/CONTEXT.md')?.toString();
  assert.ok(text, 'context is a generated output even without a language generator');
  assert.match(text, /base@1\.0\.1[\s\S]*demo@1\.0\.0/);
  assert.match(text, /Read before demo edits and approval decisions\./);
  assert.match(text, /\]\(demo\/RULES\.md\)/);
  assert.match(text, /\]\(RULES\.md\)/);
  assert.doesNotMatch(text, /unselected|SECRET_DETAIL_NOT_FOR_INDEX/);
  assert.match(text, /not automatically loaded/i);
  assert.match(text, /review.*operator/i);
  for (const [, target] of text.matchAll(/\]\(([^)]+)\)/g)) assert.ok(p.files.has(`.standards/${target}`), target);
  const again = await plan(makeFollower(), { profiles: { base: '1.0.1', demo: '1.0.0' } }, kitSource(kit));
  assert.equal(again.generated.get('.standards/CONTEXT.md').toString(), text);
  assert.equal(formatSums(Object.fromEntries(p.generated)).includes('.standards/CONTEXT.md'), true);
});
