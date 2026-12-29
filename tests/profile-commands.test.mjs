import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const source = fs.readFileSync(new URL('../src/profile-commands.mjs', import.meta.url), 'utf8');

function fixture(run) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'profile-commands-test-')));
  try {
    fs.writeFileSync(path.join(root, 'profile-commands.mjs'), source);
    fs.writeFileSync(path.join(root, 'run.mjs'), `
      import { runCommand } from './profile-commands.mjs';
      for (const cmd of JSON.parse(process.argv[2])) {
        for (const failure of runCommand(process.cwd(), 'demo', cmd)) console.log(failure);
      }
    `);
    const execute = (commands, env = {}) => {
      const result = spawnSync(process.execPath, ['run.mjs', JSON.stringify(commands)], {
        cwd: root, encoding: 'utf8', env: { ...process.env, ...env },
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    run({ root, execute });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('standalone copy preserves argv, stderr, default outputLine, and start failures', () => {
  fixture(({ root, execute }) => {
    const output = execute([
      { id: 'argv', run: [process.execPath, '-e', "console.log(JSON.stringify(process.argv.slice(1))); console.error('stderr')", 'a b', '$literal'] },
      { id: 'format', run: [process.execPath, '-e', `console.log(${JSON.stringify(path.join(root, 'file.go'))}); console.log('  second.go  ')`], failOnOutput: true },
      { id: 'missing', run: [path.join(root, 'does-not-exist')] },
      { id: 'later', run: [process.execPath, '-e', "console.log('later ran')"] },
    ]);
    assert.ok(output.includes('["a b","$literal"]\nstderr\n'));
    assert.match(output, /standards: FAIL \[demo\/format\] file.go: reported/);
    assert.match(output, /standards: FAIL \[demo\/format\] second.go: reported/);
    assert.match(output, /standards: FAIL \[demo\/missing\] could not start .*: ENOENT/);
    assert.match(output, /later ran/);
  });
});

// A local shim exercises expansion without requiring Go or installing tools.
test('goFiles expands sorted files into 200-file chunks and skips empty packages', { skip: process.platform === 'win32' }, () => {
  fixture(({ root, execute }) => {
    const bin = path.join(root, 'bin');
    const pkg = path.join(root, 'pkg');
    fs.mkdirSync(bin);
    fs.mkdirSync(pkg);
    fs.writeFileSync(path.join(bin, 'go'), `#!${process.execPath}\nconsole.log(${JSON.stringify(pkg)});\n`, { mode: 0o755 });
    const names = Array.from({ length: 201 }, (_, i) => `${String(i).padStart(3, '0')}.go`);
    for (const name of names) fs.writeFileSync(path.join(pkg, name), '');
    fs.writeFileSync(path.join(pkg, 'ignored.txt'), '');
    const cmd = { tool: 'fmt', run: [process.execPath, '-e', "console.log('files=' + process.argv.slice(1).length + ':' + process.argv[1])", '{goFiles}'] };
    const env = { PATH: bin + path.delimiter + process.env.PATH };
    const output = execute([cmd], env);
    assert.match(output, /files=200:pkg\/000.go/);
    assert.match(output, /files=1:pkg\/200.go/);
    for (const name of names) fs.unlinkSync(path.join(pkg, name));
    assert.match(execute([cmd], env), /standards: \[demo\/fmt\] no .go files -- skipped/);
  });
});
