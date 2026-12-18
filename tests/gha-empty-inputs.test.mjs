import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const kit = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(kit, 'src/profiles/gha-base/.standards/gha-base');
const pins = JSON.parse(fs.readFileSync(path.join(source, 'check.json')));
function fixture(t) {
  const root = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'gha-empty-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(source, path.join(root, '.standards/gha-base'), { recursive: true });
  assert.equal(spawnSync('git', ['init', '-q', root]).status, 0);
  return root;
}
function run(root, target, args) {
  const command = args || pins.commands.find(c => c.id === target).run.slice(2);
  return spawnSync(process.execPath, ['.standards/gha-base/tool.mjs', ...command], { cwd: root, encoding: 'utf8' });
}
for (const target of ['actionlint', 'zizmor']) {
  test(`${target}: missing and empty workflow directories are no-input success`, t => {
    const root = fixture(t);
    for (const emptyDir of [false, true]) {
      if (emptyDir) fs.mkdirSync(path.join(root, '.github/workflows'), { recursive: true });
      const result = run(root, target);
      assert.equal(result.status, 0, result.stdout + result.stderr);
    }
  });
  test(`${target}: malformed actual workflow still fails`, t => {
    const root = fixture(t);
    fs.mkdirSync(path.join(root, '.github/workflows'), { recursive: true });
    fs.writeFileSync(path.join(root, '.github/workflows/broken.yaml'), 'on: [\n');
    const result = run(root, target);
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout + result.stderr, /broken\.yaml/);
  });
}
test('zizmor: nested composite action without workflows still audited', t => {
  const root = fixture(t);
  fs.mkdirSync(path.join(root, 'actions/example'), { recursive: true });
  fs.writeFileSync(path.join(root, 'actions/example/action.yml'), 'runs: [\n');
  assert.notEqual(run(root, 'zizmor').status, 0);
});
test('explicit input remains a real tool invocation', t => {
  const root = fixture(t);
  assert.notEqual(run(root, 'actionlint', ['run', 'actionlint', 'missing.yml']).status, 0);
});
