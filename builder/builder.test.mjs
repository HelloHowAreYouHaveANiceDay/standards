import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const here = path.dirname(fileURLToPath(import.meta.url));
const ext = process.platform === 'win32' ? '.exe' : '';
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'test-builder-'));
const bin = path.join(cwd, 'bim-builder' + ext);
const runner = path.join(cwd, 'executor' + ext);
const env = {
  ...process.env,
  BUILDER_CONFIG_DIR: cwd,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: path.join(cwd, 'empty.gitconfig'),
  GH_TOKEN: 'fixture-only',
};
const run = (exe, args, options = {}) => {
  const r = spawnSync(exe, args, { cwd, env, encoding: 'utf8', ...options });
  assert.equal(r.status, 0, JSON.stringify([args, r.error, r.stdout, r.stderr]));
  return r.stdout.trim();
};
const build = (...args) => run('go', ['build', ...args], { cwd: here });
const call = (...args) => JSON.parse(run(bin, args));
const reject = (pattern, ...args) => {
  const r = spawnSync(bin, args, { cwd, env, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, pattern);
};
const git = (...args) => run('git', args);
const oid = () => git('rev-parse', 'HEAD');
const write = (name, text) => fs.writeFileSync(path.join(cwd, name), text);
const repo = 'orchard/greenhouse';
const args = [repo, '--pr', '7'];
const config = { mode: 'inspect', repositories: [repo], mirror: cwd };
const enroll = () => write('host.json', JSON.stringify(config));
function commit(name) {
  git('add', 'ci', '.standards', 'suite.js');
  git('commit', '-qm', name);
  git('update-ref', 'refs/pull/7/head', oid());
}

test(
  'native builder and protocol, offline signed evidence and default-deny boundaries',
  { timeout: 180000 },
  (t) => {
    t.after(() => fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 3 }));
    build('-o', bin, '.');
    build('-o', runner, './testdata/executor.go');
    assert.equal(call('describe', '--json').verbs.at(-1).effect, 'mutate');
    assert.equal(call('describe', '--provider').verbs.at(-1).effect, 'write');
    const rpc = JSON.parse(
      run(bin, [], { input: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'capabilities', params: {} }) }),
    );
    assert.equal(rpc.id, 7);
    assert.equal(rpc.result.mode, 'disabled');
    reject(/not enrolled/, 'run', ...args);
    reject(/invalid flag/, 'run', ...args, '--approved');
    reject(/expected OWNER/, 'inspect', '../other', '--pr', '1');
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Orchid');
    git('config', 'user.email', 'orchid@example.invalid');
    git('config', 'core.autocrlf', 'false');
    const key = path.join(cwd, 'scratch');
    run('ssh-keygen', ['-q', '-t', 'ed25519', '-f', key, '-N', '']);
    const signer = 'orchid@fern';
    const folder = '.standards/ci-local';
    fs.mkdirSync(path.join(cwd, folder), { recursive: true });
    fs.mkdirSync(path.join(cwd, 'ci'));
    write(
      folder + '/allowed_signers.org',
      signer +
        ' namespaces="ci-result@hhay",valid-before="20990101" ' +
        fs.readFileSync(key + '.pub', 'utf8'),
    );
    const suite = {
      schema: 'ci-local/1',
      os_required: 'any',
      toolchain: { node: '20' },
      suites: [{ id: 'unit', required: true, run: ['node suite.js'] }],
    };
    write('ci/suites.json', JSON.stringify(suite));
    write('suite.js', 'process.exit(1)');
    const signing = {
      mode: 'signed',
      signer,
      key,
      executor: runner,
      executorSha256: createHash('sha256').update(fs.readFileSync(runner)).digest('hex'),
    };
    for (const v of ['1.8.0', '1.9.0']) {
      fs.copyFileSync(
        path.join(here, '../profiles/ci-local', v, folder, 'ci.mjs'),
        path.join(cwd, folder, 'ci.mjs'),
      );
      commit(v);
      enroll();
      assert.equal(call('inspect', ...args).version, v);
      if (v === '1.8.0') {
        Object.assign(config, signing);
        enroll();
        const legacy = call('run', ...args, '--head', oid());
        assert.equal(legacy.published, true);
        assert.equal(legacy.native_verdict, 'fail');
        config.mode = 'inspect';
        enroll();
      }
    }
    git('checkout', '-qb', 'change');
    write('suite.js', 'process.exit(0)');
    commit('green');
    reject(/inspection-only/, 'run', ...args);
    reject(/not enrolled/, 'inspect', 'other/repo', '--pr', '7');
    fs.mkdirSync(path.join(cwd, 'run.lock'));
    reject(/Host busy/, 'run', ...args);
    fs.rmdirSync(path.join(cwd, 'run.lock'));
    reject(/head changed/, 'run', ...args, '--head', '1'.repeat(40));
    config.mode = 'local';
    enroll();
    const preview = call('run', ...args);
    assert.equal(preview.published, false);
    assert.equal(preview.outcome, 'pass');
    assert.equal(call('verify', ...args).native.verdict, 'pending');
    Object.assign(config, signing);
    enroll();
    config.mode = 'isolated';
    enroll();
    const isolated = call('run', ...args, '--head', oid());
    assert.equal(isolated.published, false);
    assert.equal(isolated.outcome, 'pass');
    assert.equal(call('verify', ...args).native.verdict, 'pending');
    config.mode = 'signed';
    enroll();
    const result = call('run', ...args, '--head', oid());
    assert.equal(result.published, true);
    assert.equal(result.verdict, 'pass');
    assert.equal(result.native_verdict, 'pass');
    assert.equal(call('status', ...args).attempt.phase, 'complete');
    assert.equal(call('run', ...args).reused, true);
    assert.equal(call('verify', ...args).evidence.verdict, 'pass');
    if (process.platform === 'win32') {
      const minimal = Object.fromEntries(
        Object.entries(env).filter(([k]) => /^(systemroot|path|temp|tmp|builder_config_dir)$/i.test(k)),
      );
      const verified = JSON.parse(run(bin, ['verify', ...args], { env: minimal }));
      assert.equal(verified.evidence.verdict, 'pass');
    }
    // This source succeeds directly, but the fixture observer explicitly rejects it.
    write('suite.js', 'process.exit(0)\n');
    commit('red');
    const failed = call('run', ...args);
    assert.equal(failed.verdict, 'fail');
    assert.equal(failed.published, true);
    write('ci/suites.json', JSON.stringify({ ...suite, setup: ['node bad.js'] }));
    commit('changed policy');
    reject(/policy changed/, 'run', ...args);
  },
);
