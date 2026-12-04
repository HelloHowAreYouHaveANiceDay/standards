// Opt-in real network/native qualification: RUBY_NATIVE_TEST=1 RUBY=/path/to/ruby node --test tests/profile-ruby-native.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { KIT_ROOT } from './helpers.mjs';

test('native installer and activation use only the exact declared runtime closure', { skip: process.env.RUBY_NATIVE_TEST !== '1', timeout: 600000 }, () => {
  const root = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'ruby-closure-'));
  const sd = path.join(root, '.standards/ruby-base');
  const source = process.env.RUBY_PROFILE_DIR || path.join(KIT_ROOT, 'profiles/ruby-base/2.0.0/.standards/ruby-base');
  fs.cpSync(source, sd, { recursive: true });
  const tools = JSON.parse(fs.readFileSync(path.join(sd, 'check.json'))).tools;
  const env = { ...process.env, HOME: path.join(root, 'home'), STANDARDS_CACHE: path.join(root, 'cache'), GEM_HOME: path.join(root, 'caller-gems'), GEM_PATH: path.join(root, 'caller-gems') };
  fs.mkdirSync(env.HOME);
  const run = (command, args) => {
    const r = spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout: 540000, maxBuffer: 16 * 1024 * 1024 });
    console.log(JSON.stringify({ command, args, status: r.status, stdout: r.stdout, stderr: r.stderr, root }));
    assert.equal(r.status, 0, `${r.error || ''}\n${r.stdout}\n${r.stderr}`);
    return r.stdout;
  };
  run('git', ['init', '-q']);
  fs.writeFileSync(path.join(root, '.rubocop.yml'), 'inherit_from: .standards/ruby-base/rubocop.yml\n');
  fs.writeFileSync(path.join(root, 'hello.rb'), "puts 'Hello'\n");
  run('git', ['add', 'hello.rb']);
  run(process.execPath, [path.join(sd, 'tool.mjs'), 'policy']);
  fs.writeFileSync(path.join(root, 'audit.rb'), `require 'json'\nat_exit { File.write('loaded.json', JSON.generate(Gem.loaded_specs.transform_values { |s| s.version.to_s })) }\n`);
  run(process.execPath, [path.join(sd, 'tool.mjs'), 'run', 'rubocop', '--require', path.join(root, 'audit.rb'), '--cache', 'false', 'hello.rb']);
  const loaded = JSON.parse(fs.readFileSync(path.join(root, 'loaded.json')));
  for (const [name, version] of Object.entries(tools)) assert.equal(loaded[name], version, `activated ${name}`);
  const homes = fs.readdirSync(path.join(env.STANDARDS_CACHE, 'ruby-gems'));
  assert.equal(homes.length, 1);
  const home = path.join(env.STANDARDS_CACHE, 'ruby-gems', homes[0]);
  const installed = JSON.parse(run(env.RUBY || 'ruby', ['-rjson', '-rrubygems', '-e', 'puts JSON.generate(Dir.glob(ARGV[0] + "/specifications/*.gemspec").map { |f| s = Gem::Specification.load(f); [s.name, s.version.to_s] }.sort)', home]));
  assert.deepEqual(installed, Object.entries(tools).sort(), 'no floating or undeclared installed dependencies');
  // Every gemspec runtime edge must be in the declared closure, even if Ruby ships it.
  run(env.RUBY || 'ruby', ['-rjson', '-rrubygems', '-e', 'tools = JSON.parse(File.read(ARGV[1]))["tools"]; Dir.glob(ARGV[0] + "/specifications/*.gemspec").each { |f| Gem::Specification.load(f).runtime_dependencies.each { |d| abort("unresolved #{d}") unless tools[d.name] && d.match?(d.name, tools[d.name]) } }', home, path.join(sd, 'check.json')]);
  // Reuse the warm cache through the same entry point.
  run(process.execPath, [path.join(sd, 'tool.mjs'), 'run', 'rubocop', '--version']);
  // An incomplete manifest must fail closed rather than use Ruby's bundled Racc.
  const missing = spawnSync(env.RUBY || 'ruby', [path.join(sd, 'run.rb'), home, ...Object.entries(tools).filter(([n]) => n !== 'racc').map(([n, v]) => `${n}:${v}`), '--', '--version'], { cwd: root, env, encoding: 'utf8' });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /unpinned or incompatible dependency parser -> racc/);
  // Deliberately pollute the private cache with the exact versions that caused the readiness failure.
  const gemRunner = ['-e', 'require "rubygems/gem_runner"; Gem::GemRunner.new.run(ARGV)', 'install', '--no-document', '--ignore-dependencies', '--install-dir'];
  run(env.RUBY || 'ruby', [...gemRunner, home, 'rubocop-ast:1.54.0', 'parser:3.3.14.0', 'regexp_parser:2.13.4']);
  run(process.execPath, [path.join(sd, 'tool.mjs'), 'run', 'rubocop', '--require', path.join(root, 'audit.rb'), '--cache', 'false', 'hello.rb']);
  const warmLoaded = JSON.parse(fs.readFileSync(path.join(root, 'loaded.json')));
  for (const [name, version] of Object.entries(tools)) assert.equal(warmLoaded[name], version, `warm activated ${name}`);
  // Minitest is a follower test dependency, not part of the lint tool closure.
  run(env.RUBY || 'ruby', [...gemRunner, env.GEM_HOME, 'minitest:5.25.4']);
  fs.writeFileSync(path.join(root, 'smoke_test.rb'), "require 'minitest/autorun'\nclass SmokeTest < Minitest::Test\n  def test_native_runtime\n    assert_equal 4, 2 + 2\n  end\nend\n");
  run(env.RUBY || 'ruby', ['smoke_test.rb']);
});
