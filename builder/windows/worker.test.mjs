// Native Windows acceptance checks. No signing, network services or real credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

test(
  'Windows worker confines a disposable checkout and drains its job',
  {
    skip: process.platform !== 'win32' || process.arch !== 'x64',
    timeout: 60000,
  },
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bim-builder-'));
    const exe = path.join(root, 'worker.exe');
    const work = path.join(root, 'worker');
    const tools = path.join(root, 'toolkit', 'bin');
    const run = (program, overrides = {}) =>
      spawnSync(exe, [], {
        input: JSON.stringify({
          version: 1,
          kind: 'command',
          work,
          program,
          argv: [],
          env: {},
          timeout: 6000,
          ...overrides,
        }),
        env: { ...process.env, GH_TOKEN: 'synthetic' },
        encoding: 'utf8',
        timeout: 15000,
        windowsHide: true,
      });
    t.after(() => {
      if (fs.existsSync(path.join(root, 'container.id'))) {
        const cleanup = run('', { kind: 'cleanup' });
        assert.equal(cleanup.status, 0, cleanup.stderr);
        assert.equal(fs.existsSync(path.join(root, 'container.id')), false);
      }
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    });
    const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
    const helper = path.join(root, 'check.exe');
    const compiled = spawnSync(
      compiler,
      [
        '/nologo',
        '/noconfig',
        '/platform:x64',
        '/reference:System.dll',
        '/out:' + helper,
        fileURLToPath(new URL('NullDevice.cs', import.meta.url)),
      ],
      { encoding: 'utf8' },
    );
    assert.equal(compiled.status, 0, compiled.stdout);
    const synthetic = spawnSync(helper, ['test'], { encoding: 'utf8' });
    assert.equal(synthetic.status, 0, synthetic.stderr);
    assert.match(synthetic.stdout, /rollback passed/);
    const built = spawnSync(
      compiler,
      [
        '/nologo',
        '/optimize+',
        '/platform:x64',
        '/reference:System.Web.Extensions.dll',
        '/out:' + exe,
        fileURLToPath(new URL('Worker.cs', import.meta.url)),
      ],
      { encoding: 'utf8' },
    );
    assert.equal(built.status, 0, built.stdout);
    fs.mkdirSync(work);
    fs.mkdirSync(tools, { recursive: true });
    fs.copyFileSync(process.execPath, path.join(tools, 'node.exe'));
    fs.writeFileSync(path.join(root, 'canary'), 'synthetic');
    fs.writeFileSync(path.join(tools, 'readonly'), 'original');
    fs.writeFileSync(
      path.join(work, 'check.js'),
      `
    const fs=require('node:fs'), assert=require('node:assert/strict');
    assert(!process.env.GH_TOKEN);
    assert.throws(()=>fs.readFileSync('../canary'), /EPERM|EACCES/);
    assert.throws(()=>fs.writeFileSync('../canary','edited'), /EPERM|EACCES/);
    assert.throws(()=>fs.writeFileSync('../toolkit/bin/readonly','edited'), /EPERM|EACCES/);
    fs.writeFileSync('output','ok');
    fs.writeFileSync(process.env.TEMP+'/output','ok');
    console.log('checked');
  `,
    );
    assert.equal(run('echo invalid', { env: { PATH: 'elsewhere' } }).status, 2);
    const probe = run('node', { kind: 'probe', argv: ['--version'] });
    assert.equal(probe.status, 0, probe.stderr);
    assert.match(probe.stdout, /^v\d+/);
    const checked = run('node check.js');
    assert.equal(checked.status, 0, checked.stderr);
    assert.match(checked.stdout, /checked/);
    assert.equal(run('type output').stdout.trim(), 'ok');
    assert.equal(fs.readFileSync(path.join(root, 'canary'), 'utf8'), 'synthetic');
    assert.equal(fs.readFileSync(path.join(tools, 'readonly'), 'utf8'), 'original');
    assert.equal(run('exit /b 7').status, 1);
    const nul = run('type nul > nul', { kind: 'probe' });
    assert.ok([0, 1].includes(nul.status), nul.stderr);
    t.diagnostic(nul.status ? 'NUL unavailable, host unsuitable for Cargo' : 'NUL available');
    fs.writeFileSync(
      path.join(work, 'late.js'),
      `
    const fs=require('fs');
    fs.writeFileSync('started','yes');
    setTimeout(()=>fs.writeFileSync('survived','bad'),1800);
  `,
    );
    const timeout = run('node late.js', { timeout: 1000 });
    assert.equal(timeout.status, 2, timeout.stderr);
    assert.match(timeout.stderr, /deadline/);
    assert.equal(fs.existsSync(path.join(work, 'started')), true);
    await delay(1400);
    assert.equal(fs.existsSync(path.join(work, 'survived')), false);
  },
);
