import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { planManifest } from '../src/plan-manifest.mjs';
import { renderLock } from '../src/verify-lock.mjs';
import { withRequiredGate } from '../src/v2-required-suite.mjs';

const repository = fileURLToPath(new URL('../', import.meta.url));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const row = (name, bytes) => ({ path: name, type: 'file', sha256: digest(bytes) });

function fixture(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portable-check-test-'));
  const write = (name, bytes) => {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
  };
  try {
    const catalog = {};
    const files = [];
    for (const [component, version] of [['base', '1.0.1'], ['ci-local', '1.1.1']]) {
      const release = path.join(repository, 'profiles', component, version);
      const sums = fs.readFileSync(path.join(release, 'SHA256SUMS'));
      const paths = [];
      for (const line of sums.toString().trim().split('\n')) {
        const [sha256, name] = line.split('  ');
        const bytes = fs.readFileSync(path.join(release, name));
        assert.equal(digest(bytes), sha256, `released hash: ${name}`);
        const installed = name === '.standards/check.mjs'
          ? fs.readFileSync(path.join(repository, 'src/portable-check.mjs')) : bytes;
        write(name, installed);
        paths.push(name);
        files.push(row(name, installed));
      }
      if (component === 'base') {
        for (const module of ['verify-installed', 'verify-lock', 'inventory', 'collect',
          'resolve', 'plan-manifest', 'plan-blobs']) {
          const name = `.standards/v2/${module}.mjs`;
          const bytes = fs.readFileSync(path.join(repository, 'src', `${module}.mjs`));
          write(name, bytes);
          paths.push(name);
          files.push(row(name, bytes));
        }
      }
      if (component === 'ci-local') {
        const name = '.standards/ci-local.SHA256SUMS';
        write(name, sums);
        paths.push(name);
        files.push(row(name, sums));
      }
      catalog[component] = { default: version, versions: { [version]: {
        paths, requires: {}, conflicts: [], options: {},
      } } };
    }
    const manifest = { schema: 2, components: {
      base: { version: '1.0.1' }, 'ci-local': { version: '1.1.1' },
    } };
    // Historical source and a local test catalog, not release authority.
    const expected = { revision: '5567a82c0af05d65b08abf32fd52184da4db4468',
      sha256: digest(JSON.stringify(catalog)), checks: ['base', 'ci-local'], files };
    const inputs = JSON.stringify({ manifest, catalog, expected });
    write('ci/standards-inputs.json', inputs);
    write('.standards.json', planManifest(null, manifest, catalog).after.bytes);
    write('.standards/lock.json', renderLock(manifest, catalog, expected));
    const suites = withRequiredGate({ schema: 'ci-local/1', os_required: 'any',
      suites: [
        { id: 'fmt', required: true, os: 'any', run: ['cargo fmt --all --check'] },
        { id: 'clippy', required: true, os: 'any', run: ['cargo clippy --all-targets -- -D warnings'] },
        { id: 'test', required: true, os: 'any', run: ['cargo test'] },
      ],
    });
    write('ci/suites.json', JSON.stringify(suites));
    const check = (success) => {
      const result = spawnSync(process.execPath, [path.join(root, '.standards/check.mjs')], {
        cwd: os.tmpdir(), encoding: 'utf8',
      });
      assert.ifError(result.error);
      assert.equal(result.signal, null);
      assert.equal(result.status, success ? 0 : 1, result.stderr);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr, success ? '' : 'portable check failed\n');
      assert.equal(fs.existsSync(path.join(root, 'src')), false);
      assert.equal(fs.existsSync(path.join(root, 'node_modules')), false);
    };
    run({ root, write, check, manifest, catalog, expected, inputs, suites });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('copied entry verifies real releases before checking actual suites, and recovers after suite repair', () => {
  fixture(({ write, check, suites }) => {
    check(true);
    const invalid = structuredClone(suites);
    invalid.suites.find((suite) => suite.id === 'fmt').timeout_min = 0;
    write('ci/suites.json', JSON.stringify(invalid));
    check(false);
    write('ci/suites.json', JSON.stringify(suites));
    check(true);
  });
});

test('trusted expectations reject editorconfig drift even with a regenerated local lock', () => {
  fixture(({ root, write, check, manifest, catalog, expected }) => {
    const original = fs.readFileSync(path.join(root, '.editorconfig'));
    const drift = Buffer.concat([original, Buffer.from('# drift\n')]);
    write('.editorconfig', drift);
    check(false);
    const refreshed = { ...expected, files: expected.files.map((file) =>
      file.path === '.editorconfig' ? row(file.path, drift) : file) };
    write('.standards/lock.json', renderLock(manifest, catalog, refreshed));
    check(false);
    write('.editorconfig', original);
    write('.standards/lock.json', renderLock(manifest, catalog, expected));
    check(true);
  });
});

test('manifest whitespace and missing or malformed fixed inputs fail closed', () => {
  fixture(({ root, write, check, inputs }) => {
    const canonical = fs.readFileSync(path.join(root, '.standards.json'));
    write('.standards.json', Buffer.concat([canonical, Buffer.from(' ')]));
    check(false);
    write('.standards.json', canonical);
    fs.unlinkSync(path.join(root, 'ci/standards-inputs.json'));
    check(false);
    for (const invalid of ['SECRET malformed JSON', 'null', '{}',
      JSON.stringify({ ...JSON.parse(inputs), expected: {} })]) {
      write('ci/standards-inputs.json', invalid);
      check(false);
    }
    write('ci/standards-inputs.json', inputs);
    check(true);
  });
});

test('verification failure prevents executing a replaced ci-local tool', () => {
  fixture(({ root, write, check }) => {
    write('.standards/ci-local/ci.mjs',
      "import fs from 'node:fs'; fs.writeFileSync('executed', 'SECRET tool output');\n");
    check(false);
    assert.equal(fs.existsSync(path.join(root, 'executed')), false);
  });
});

test('missing and broken verifier imports fail with only the fixed diagnostic', () => {
  fixture(({ root, write, check }) => {
    const name = '.standards/v2/verify-installed.mjs';
    const original = fs.readFileSync(path.join(root, name));
    fs.unlinkSync(path.join(root, name));
    check(false);
    write(name, 'SECRET invalid JavaScript');
    check(false);
    write(name, "throw new Error('SECRET import failure');\n");
    check(false);
    write(name, original);
    check(true);
  });
});
