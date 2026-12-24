import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
  const root = fs.mkdtempSync(path.join(repository, '.distributor-check-test-'));
  const override = Buffer.from('* text=auto\n# repository override\n');
  const write = (name, bytes) => {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
  };
  try {
    fs.cpSync(path.join(repository, 'src'), path.join(root, 'src'), { recursive: true });
    const catalog = {};
    const files = [];
    for (const [component, version] of [['base', '1.0.1'], ['ci-local', '1.8.0']]) {
      const release = path.join(repository, 'profiles', component, version);
      const sums = fs.readFileSync(path.join(release, 'SHA256SUMS'));
      const paths = [];
      for (const line of sums.toString().trim().split('\n')) {
        const [sha256, name] = line.split('  ');
        const bytes = fs.readFileSync(path.join(release, name));
        assert.equal(digest(bytes), sha256, `released hash: ${name}`);
        if (name === '.gitattributes') continue;
        const installed = name === '.standards/check.mjs'
          ? fs.readFileSync(path.join(repository, 'src/distributor-check.mjs')) : bytes;
        write(name, installed);
        paths.push(name);
        files.push(row(name, installed));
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
    write('.gitattributes', override);
    const manifest = { schema: 2, components: {
      base: { version: '1.0.1' }, 'ci-local': { version: '1.8.0' },
    } };
    // Historical source and a local test catalog, not release authority.
    const expected = { revision: 'd84b064f658b8f148199016c75a42977529a617a',
      sha256: digest(JSON.stringify(catalog)), checks: ['base', 'ci-local'], files };
    const inputs = JSON.stringify({ manifest, catalog, expected });
    write('src/distributor-inputs.json', inputs);
    write('.standards.json', planManifest(null, manifest, catalog).after.bytes);
    write('.standards/lock.json', renderLock(manifest, catalog, expected));
    const suites = withRequiredGate(JSON.parse(fs.readFileSync(path.join(repository, 'ci/suites.json'))));
    write('ci/suites.json', JSON.stringify(suites));
    const check = (success) => {
      const result = spawnSync(process.execPath, ['.standards/check.mjs'], {
        cwd: root, encoding: 'utf8',
      });
      assert.ifError(result.error);
      assert.equal(result.signal, null);
      assert.equal(result.status, success ? 0 : 1, result.stderr);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr, success ? '' : 'Distributor check failed\n');
      assert.deepEqual(fs.readFileSync(path.join(root, '.gitattributes')), override);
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
    invalid.suites[0].timeout_min = 0;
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
    fs.unlinkSync(path.join(root, 'src/distributor-inputs.json'));
    check(false);
    for (const invalid of ['SECRET malformed JSON', 'null', '{}',
      JSON.stringify({ ...JSON.parse(inputs), expected: {} })]) {
      write('src/distributor-inputs.json', invalid);
      check(false);
    }
    write('src/distributor-inputs.json', inputs);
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
