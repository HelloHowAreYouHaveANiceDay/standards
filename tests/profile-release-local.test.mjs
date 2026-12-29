// release-local 1.1.0: release / deploy / check against fixture repos. `ci verify` is a stub vendored as the sibling
// .standards/ci-local/ci.mjs (exit code from STUB_CI_EXIT); `gh` is a PATH shim that logs argv and never touches GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { KIT_ROOT, tmpdir } from './helpers.mjs';

const DIR = process.env.RELEASE_LOCAL_SRC || !fs.existsSync(path.join(KIT_ROOT, 'profiles/release-local/1.1.0'))
  ? path.join(KIT_ROOT, 'src/profiles/release-local') : path.join(KIT_ROOT, 'profiles/release-local/1.1.0');
const REL = path.join(DIR, '.standards/release-local/release.mjs');
const ROOT = tmpdir('release-local-');
const win = process.platform === 'win32';
const sh = (cwd, cmd, args) => { const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, `${cmd} ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const g = (cwd, ...a) => sh(cwd, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a]);
const w = (repo, rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };

// Fake gh: logs {argv, token} as one JSON line to $GH_LOG, exits $GH_EXIT (default 0), prints a release URL.
const SHIM = path.join(ROOT, 'shim');
fs.mkdirSync(SHIM);
fs.writeFileSync(path.join(SHIM, 'gh.mjs'), `import fs from 'node:fs';
fs.appendFileSync(process.env.GH_LOG, JSON.stringify({ argv: process.argv.slice(2), token: process.env.GH_TOKEN ?? null, files: process.argv.slice(2).filter((a) => fs.existsSync(a) && fs.statSync(a).isFile()).map((a) => [a.split(/[\\\\/]/).pop(), fs.readFileSync(a, 'utf8').length]) }) + '\\n');
console.log('https://github.com/o/r/releases/tag/' + process.argv[4]);
process.exit(Number(process.env.GH_EXIT ?? 0));
`);
fs.writeFileSync(path.join(SHIM, 'gh'), `#!/bin/sh\nexec node "$(dirname "$0")/gh.mjs" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(SHIM, 'gh.cmd'), '@echo off\r\nnode "%~dp0gh.mjs" %*\r\n');

const STUB_CI = `const code = Number(process.env.STUB_CI_EXIT ?? 0);
const verdict = { 0: 'pass', 1: 'fail', 2: 'pending' }[code] ?? 'error';
console.log(JSON.stringify({ ok: true, result: { verdict, reasons: [] , sha: process.argv[process.argv.indexOf('--sha') + 1] } }));
process.exit(code);
`;
let n = 0;
function fixture({ release = {}, deploy, files = {}, tag = 'v1.2.3', pkgVersion = '1.2.3', name } = {}) {
  const repo = path.join(ROOT, name ?? `r${++n}`);
  fs.mkdirSync(repo, { recursive: true });
  w(repo, '.standards/ci-local/ci.mjs', STUB_CI);
  w(repo, '.standards/release-local/release.mjs', fs.readFileSync(REL, 'utf8'));
  w(repo, 'package.json', JSON.stringify({ name: 'x', version: pkgVersion }));
  w(repo, 'build.mjs', "import fs from 'node:fs'; fs.mkdirSync('dist', { recursive: true }); fs.writeFileSync('dist/app-' + process.argv[2] + '.zip', 'zip-' + process.argv[2]); fs.writeFileSync('dist/b.txt', 'bee');\n");
  w(repo, 'ci/release.json', JSON.stringify({ schema: 'release/1', version_source: { file: 'package.json', json: 'version' }, build: [['node', 'build.mjs', '{version}']], assets: ['dist/*.zip', 'dist/b.txt'], ...release }, null, 2));
  if (deploy) w(repo, 'ci/deploy.json', JSON.stringify({ schema: 'deploy/1', ...deploy }, null, 2));
  for (const [f, c] of Object.entries(files)) w(repo, f, c);
  w(repo, '.gitignore', 'dist/\nseen.txt\nran.txt\npost-ran.txt\n');
  sh(repo, 'git', ['init', '-q', '-b', 'main']);
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'main');
  if (tag) g(repo, 'tag', tag);
  return repo;
}
function rel(repo, args, extra = {}) {
  const log = path.join(ROOT, `gh-${++n}.log`);
  const env = { ...process.env, PATH: `${SHIM}${path.delimiter}${process.env.PATH}`, GH_LOG: log, GH_TOKEN: 'tok-SECRET-123', HERMES_DEPLOY_SECRETS_DIR: path.join(ROOT, 'no-secrets'), ...extra };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  const r = spawnSync(process.execPath, [path.join(repo, '.standards/release-local/release.mjs'), ...args, '--json'], { cwd: repo, encoding: 'utf8', env });
  let j; try { j = JSON.parse(r.stdout); } catch { assert.fail(`no envelope (exit ${r.status}): ${r.stdout}${r.stderr}`); }
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { code: r.status, ...j, calls, raw: r.stdout + r.stderr };
}
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

test('release: version==tag, ci green, build, sha256, gh release create with token, post hook last', () => {
  const repo = fixture({ release: { post: [['node', 'post.mjs', '{tag}', '{version}']] }, files: { 'post.mjs': "import fs from 'node:fs'; fs.writeFileSync('post-ran.txt', [process.argv[2], process.argv[3], process.env.RELEASE_TAG, process.env.RELEASE_SHA].join(' '));\n" } });
  const r = rel(repo, ['release', 'v1.2.3']);
  assert.equal(r.code, 0, r.raw);
  assert.equal(r.result.published, true);
  assert.deepEqual(r.result.assets, ['dist/app-1.2.3.zip', 'dist/b.txt']);
  assert.equal(r.result.sha256['app-1.2.3.zip'], sha256('zip-1.2.3'));
  assert.equal(r.result.sha256['b.txt'], sha256('bee'));
  assert.equal(r.calls.length, 1);
  const c = r.calls[0];
  assert.deepEqual(c.argv.slice(0, 2), ['release', 'create']);
  assert.equal(c.argv[2], 'v1.2.3');
  assert.ok(c.argv.includes('--verify-tag'));
  assert.equal(c.token, 'tok-SECRET-123');
  assert.deepEqual(c.files.map((f) => f[0]).sort(), ['SHA256SUMS', 'app-1.2.3.zip', 'b.txt']);
  assert.equal(fs.readFileSync(path.join(repo, 'post-ran.txt'), 'utf8'), `v1.2.3 1.2.3 v1.2.3 ${g(repo, 'rev-parse', 'HEAD')}`);
  assert.ok(!r.raw.includes('tok-SECRET-123'), 'token never printed');
});

test('release: tag != version -> version-mismatch, nothing built or published', () => {
  const repo = fixture({ pkgVersion: '1.2.4' });
  const r = rel(repo, ['release', 'v1.2.3']);
  assert.equal(r.code, 1); assert.equal(r.error.code, 'version-mismatch');
  assert.equal(r.calls.length, 0); assert.ok(!fs.existsSync(path.join(repo, 'dist')));
});

test('release: version sources toml and regex', () => {
  const toml = fixture({ release: { version_source: { file: 'Cargo.toml', toml: 'package.version' } }, files: { 'Cargo.toml': '[workspace.package]\nversion = "9.9.9"\n\n[package]\nname = "x"\nversion = "1.2.3" # c\n' } });
  assert.equal(rel(toml, ['release', 'v1.2.3', '--dry-run']).code, 0);
  const re = fixture({ release: { version_source: { file: 'v.py', regex: "__version__ = '([^']+)'" } }, files: { 'v.py': "__version__ = '1.2.3'\n" } });
  assert.equal(rel(re, ['release', 'v1.2.3', '--dry-run']).code, 0);
});

test('release: ci verify red -> ci-not-green (1); pending -> ci-pending (2); neither builds nor publishes', () => {
  const repo = fixture();
  const red = rel(repo, ['release', 'v1.2.3'], { STUB_CI_EXIT: '1' });
  assert.equal(red.code, 1); assert.equal(red.error.code, 'ci-not-green'); assert.match(red.error.message, /fail/);
  const pend = rel(repo, ['release', 'v1.2.3'], { STUB_CI_EXIT: '2' });
  assert.equal(pend.code, 2); assert.equal(pend.error.code, 'ci-pending');
  assert.equal(red.calls.length + pend.calls.length, 0); assert.ok(!fs.existsSync(path.join(repo, 'dist')));
});

test('release: no tag, wrong HEAD, dirty tree, missing token, missing asset, failing build', () => {
  const noTag = fixture({ tag: null });
  assert.equal(rel(noTag, ['release', 'v1.2.3']).error.code, 'git');
  const moved = fixture();
  w(moved, 'x.txt', 'x'); g(moved, 'add', '-A'); g(moved, 'commit', '-q', '-m', 'later');
  assert.equal(rel(moved, ['release', 'v1.2.3']).error.code, 'wrong-checkout');
  const dirty = fixture();
  w(dirty, 'stray.txt', 'x');
  assert.equal(rel(dirty, ['release', 'v1.2.3']).error.code, 'dirty-checkout');
  const ok = fixture();
  assert.equal(rel(ok, ['release', 'v1.2.3'], { GH_TOKEN: undefined }).error.code, 'no-token');
  const noAsset = fixture({ release: { assets: ['dist/nope.bin'] } });
  assert.equal(rel(noAsset, ['release', 'v1.2.3']).error.code, 'asset-missing');
  const bad = fixture({ release: { build: [['node', '-e', 'process.exit(7)']] } });
  const r = rel(bad, ['release', 'v1.2.3']);
  assert.equal(r.error.code, 'build-failed'); assert.equal(r.calls.length, 0);
});

test('release: gh failure -> gh-failed (3); post hook failure says the release IS published', () => {
  const repo = fixture();
  const r = rel(repo, ['release', 'v1.2.3'], { GH_EXIT: '1' });
  assert.equal(r.code, 3); assert.equal(r.error.code, 'gh-failed');
  const hook = fixture({ release: { post: [['node', '-e', 'process.exit(5)']] } });
  const p = rel(hook, ['release', 'v1.2.3']);
  assert.equal(p.error.code, 'post-failed'); assert.match(p.error.message, /IS published/); assert.equal(p.calls.length, 1);
});

test('release: --dry-run runs the gates and the build but never calls gh (and needs no token)', () => {
  const repo = fixture();
  const r = rel(repo, ['release', 'v1.2.3', '--dry-run'], { GH_TOKEN: undefined });
  assert.equal(r.code, 0); assert.equal(r.result.dry_run, true); assert.equal(r.result.published, false); assert.equal(r.calls.length, 0);
  assert.equal(rel(repo, ['release', 'v1.2.3', '--dry-run'], { STUB_CI_EXIT: '1' }).error.code, 'ci-not-green');
});

const secretsDir = (repoName, text) => { const d = path.join(ROOT, `secrets-${repoName}`); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `${repoName}.env`), text); return d; };

test('deploy: green record + secrets file -> steps run with the env; secret values never reach output', () => {
  const name = 'dep-ok';
  const repo = fixture({ name, tag: null, deploy: { steps: [['node', 'show.mjs'], 'node show.mjs'] }, files: { 'show.mjs': "import fs from 'node:fs'; console.log('value=' + process.env.API_TOKEN); fs.appendFileSync('seen.txt', process.env.API_TOKEN + ',' + process.env.QUOTED + '\\n');\n" } });
  const dir = secretsDir(name, '# c\nAPI_TOKEN=abcd-1234-SECRET\nexport QUOTED="two words"\n');
  const head = g(repo, 'rev-parse', 'HEAD');
  const r = rel(repo, ['deploy', head], { HERMES_DEPLOY_SECRETS_DIR: dir });
  assert.equal(r.code, 0, r.raw);
  assert.equal(fs.readFileSync(path.join(repo, 'seen.txt'), 'utf8'), 'abcd-1234-SECRET,two words\nabcd-1234-SECRET,two words\n');
  assert.ok(!r.raw.includes('abcd-1234-SECRET') && !r.raw.includes('two words'), 'secrets never printed');
  assert.equal(r.result.repo_secrets, `${name}.env`);
});

test('deploy: no secrets file -> secrets-missing (1), no step runs; secrets:false opts out', () => {
  const repo = fixture({ name: 'dep-nosecrets', tag: null, deploy: { steps: [['node', '-e', "require('fs').writeFileSync('ran.txt','1')"]] }, });
  const head = g(repo, 'rev-parse', 'HEAD');
  const r = rel(repo, ['deploy', head]);
  assert.equal(r.code, 1); assert.equal(r.error.code, 'secrets-missing');
  assert.ok(!fs.existsSync(path.join(repo, 'ran.txt')));
  const open = fixture({ name: 'dep-open', tag: null, deploy: { secrets: false, steps: [['node', '-e', "require('fs').writeFileSync('ran.txt','1')"]] }, });
  assert.equal(rel(open, ['deploy', g(open, 'rev-parse', 'HEAD')]).code, 0);
  assert.ok(fs.existsSync(path.join(open, 'ran.txt')));
});

test('deploy: record not green -> ci-not-green / ci-pending; step failure -> deploy-failed; wrong HEAD refused', () => {
  const name = 'dep-red';
  const repo = fixture({ name, tag: null, deploy: { steps: [['node', '-e', 'process.exit(3)']] } });
  const dir = secretsDir(name, 'K=v-12345\n');
  const head = g(repo, 'rev-parse', 'HEAD');
  assert.equal(rel(repo, ['deploy', head], { HERMES_DEPLOY_SECRETS_DIR: dir, STUB_CI_EXIT: '1' }).error.code, 'ci-not-green');
  assert.equal(rel(repo, ['deploy', head], { HERMES_DEPLOY_SECRETS_DIR: dir, STUB_CI_EXIT: '2' }).code, 2);
  assert.equal(rel(repo, ['deploy', head], { HERMES_DEPLOY_SECRETS_DIR: dir }).error.code, 'deploy-failed');
  w(repo, 'y.txt', 'y'); g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'next');
  assert.equal(rel(repo, ['deploy', head], { HERMES_DEPLOY_SECRETS_DIR: dir }).error.code, 'wrong-checkout');
});

test('check: lints ci/release.json and ci/deploy.json; absent files pass', () => {
  const repo = fixture({ tag: null });
  assert.equal(rel(repo, ['check']).code, 0);
  w(repo, 'ci/release.json', JSON.stringify({ schema: 'release/1', post: ['not-argv'], version_source: { file: 'package.json' } }));
  w(repo, 'ci/deploy.json', JSON.stringify({ schema: 'deploy/1', steps: [] }));
  const r = rel(repo, ['check']);
  assert.equal(r.code, 1);
  assert.match(r.result.findings.join('\n'), /ci\/release\.json: post must be a list of argv lists/);
  assert.match(r.result.findings.join('\n'), /ci\/deploy\.json: steps must be a non-empty list/);
});

test('release-local is zero-dependency (node: imports only)', () => {
  const src = fs.readFileSync(REL, 'utf8');
  assert.deepEqual([...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]).filter((m) => !m.startsWith('node:')), []);
  assert.deepEqual(fs.readdirSync(path.join(DIR, '.standards/release-local')).sort(), ['RULES.md', 'check.json', 'release.mjs']);
});

// ---------- watch ----------
const logStep = ['node', '-e', "require('fs').appendFileSync(process.env.DEPLOY_LOG, 'x')"];
async function liveServer(commit) {
  const s = { hits: 0, status: 200, body: JSON.stringify({ commit }) };
  const srv = http.createServer((q, res) => { s.hits++; res.statusCode = s.status; res.end(s.body); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  s.url = `http://127.0.0.1:${srv.address().port}/version.json`;
  s.close = () => srv.close();
  return s;
}
// A clone with origin (bare) at c2; live at c1 by default. Returns paths and helpers.
async function wsetup({ steps = [logStep], secrets = false, live } = {}) {
  const name = `w${++n}`;
  const repo = fixture({ name, tag: null, deploy: { repo: name, ...(secrets ? {} : { secrets: false }), steps } });
  const origin = path.join(ROOT, `${name}-origin.git`);
  sh(ROOT, 'git', ['init', '-q', '--bare', '-b', 'main', origin]);
  g(repo, 'remote', 'add', 'origin', origin);
  g(repo, 'push', '-q', 'origin', 'main');
  const c1 = g(repo, 'rev-parse', 'HEAD');
  w(repo, 'next.txt', 'n'); g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'next'); g(repo, 'push', '-q', 'origin', 'main');
  const c2 = g(repo, 'rev-parse', 'HEAD');
  const srv = await liveServer(live ?? c1);
  const stateDir = path.join(ROOT, `${name}-state`);
  const cfgPath = path.join(ROOT, `${name}-watch.json`);
  const write = (extra = {}, repoExtra = {}) => fs.writeFileSync(cfgPath, JSON.stringify({ schema: 'deploy-watch/1', state_dir: stateDir, repos: [{ repo: name, clone: repo, live_url: srv.url, ...repoExtra }], ...extra }));
  write();
  const log = path.join(ROOT, `${name}-deploy.log`);
  const run = (args = [], env = {}) => new Promise((ok) => {
    const p = spawn(process.execPath, [REL, 'watch', '--config', cfgPath, ...args], { cwd: ROOT, env: { ...process.env, DEPLOY_LOG: log, HERMES_DEPLOY_SECRETS_DIR: path.join(ROOT, 'no-secrets'), ...env } });
    let out = ''; let err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => ok({ code, out, err }));
  });
  const deploys = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').length : 0);
  const state = () => JSON.parse(fs.readFileSync(path.join(stateDir, `${name}.json`), 'utf8'));
  const worktrees = () => g(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree '));
  return { name, repo, c1, c2, srv, stateDir, cfgPath, write, run, deploys, state, worktrees, lock: path.join(stateDir, `${name}.lock`) };
}

test('watch: newer head, green verify, live is an ancestor -> one deploy, one line, state written, second pass quiet', async () => {
  const s = await wsetup();
  try {
    const r = await s.run();
    assert.equal(r.code, 0, r.err); assert.equal(r.out, `${s.name} deployed ${s.c2.slice(0, 7)}\n`);
    assert.equal(s.deploys(), 1);
    assert.equal(s.state().sha, s.c2); assert.equal(s.state().outcome, 'deployed');
    assert.deepEqual(s.worktrees(), [`worktree ${fs.realpathSync(s.repo)}`]);
    assert.ok(!fs.existsSync(s.lock));
    const hits = s.srv.hits;
    const r2 = await s.run(['--once']);
    assert.equal(r2.out, ''); assert.equal(s.deploys(), 1); assert.equal(s.srv.hits, hits, 'sticky skip makes no live read');
  } finally { s.srv.close(); }
});

test('watch: pending, failed verify, non-ancestor live and live == head never deploy', async () => {
  const s = await wsetup();
  try {
    assert.equal((await s.run([], { STUB_CI_EXIT: '2' })).out, '');
    assert.equal((await s.run([], { STUB_CI_EXIT: '1' })).out, `${s.name} ci-failed ${s.c2.slice(0, 7)}\n`);
    s.srv.body = JSON.stringify({ commit: 'a'.repeat(40) });
    assert.equal((await s.run()).out, `${s.name} not-descendant ${s.c2.slice(0, 7)}\n`);
    s.srv.body = JSON.stringify({ commit: s.c2.slice(0, 7).toUpperCase() });
    assert.equal((await s.run()).out, '');
    assert.equal(s.deploys(), 0);
  } finally { s.srv.close(); }
});

test('watch: reported outcomes print once per head; deployed and deploy-failed also skip live, verify and deploy', async () => {
  const s = await wsetup();
  try {
    const sha7 = s.c2.slice(0, 7);
    const once = async (line, env = {}) => {
      fs.rmSync(path.join(s.stateDir, `${s.name}.json`), { force: true });
      assert.equal((await s.run([], env)).out, line); assert.equal((await s.run([], env)).out, '');
    };
    await once(`${s.name} ci-failed ${sha7}\n`, { STUB_CI_EXIT: '1' });
    s.srv.body = JSON.stringify({ commit: 'b'.repeat(40) });
    await once(`${s.name} not-descendant ${sha7}\n`);
    s.srv.status = 500;
    await once(`${s.name} error live: live read returned HTTP 500\n`);
    s.srv.status = 200; s.srv.body = JSON.stringify({ commit: s.c1 });
    // deploy-failed: a failing step
    const f = await wsetup({ steps: [['node', '-e', 'console.error("boom"); process.exit(3)']] });
    try {
      const a = await f.run();
      const lines = a.out.trim().split('\n');
      assert.equal(lines[0], `${f.name} deploy failed ${f.c2.slice(0, 7)}: deploy-failed`);
      assert.match(lines.slice(1).join('\n'), /step 1 \(node\) exited 3: boom/);
      assert.equal(f.state().outcome, 'deploy-failed'); assert.equal(f.state().step, 'deploy');
      assert.deepEqual(f.worktrees().length, 1);
      const hits = f.srv.hits;
      assert.equal((await f.run()).out, ''); assert.equal(f.srv.hits, hits);
    } finally { f.srv.close(); }
  } finally { s.srv.close(); }
});

test('watch: paused (global or repo) and an existing lock deploy nothing and print nothing', async () => {
  const s = await wsetup();
  try {
    s.write({ paused: true });
    assert.equal((await s.run()).out, '');
    s.write({}, { paused: true, clone: path.join(ROOT, 'does-not-exist') });
    assert.equal((await s.run()).out, '');
    assert.equal(s.srv.hits, 0);
    s.write();
    fs.mkdirSync(s.stateDir, { recursive: true });
    fs.writeFileSync(s.lock, '99999\n');
    const r = await s.run();
    assert.equal(r.code, 0); assert.equal(r.out, '');
    assert.equal(fs.readFileSync(s.lock, 'utf8'), '99999\n');
    assert.equal(s.deploys(), 0); assert.equal(s.srv.hits, 0);
    assert.ok(!fs.existsSync(path.join(s.stateDir, `${s.name}.json`)));
  } finally { s.srv.close(); }
});

test('watch: check --config lists every broken rule; valid file passes', async () => {
  const s = await wsetup();
  try {
    const repo = fixture({ tag: null });
    const ok = rel(repo, ['check', '--config', s.cfgPath]);
    assert.equal(ok.code, 0, ok.raw);
    const bad = path.join(ROOT, 'bad-watch.json');
    fs.writeFileSync(bad, JSON.stringify({ schema: 'x', state_dir: 'rel', paused: 1, extra: 1, repos: [{ repo: 'a', clone: '/x', live_url: 'ftp://h', foo: 1 }, { repo: 'A', clone: 'x', live_url: 'http://h', paused: 'y' }, { repo: '..', clone: '/x', live_url: 'http://h' }] }));
    const r = rel(repo, ['check', '--config', bad]);
    assert.equal(r.code, 1);
    const f = r.result.findings;
    for (const m of ['schema must be', 'state_dir must be an absolute path', 'paused must be a boolean', 'extra is not a known key', 'repos[0].live_url must be an http: or https: URL', 'repos[0].foo is not a known key', 'repos[1].repo duplicates', 'repos[1].clone must be an absolute path', 'repos[1].paused must be a boolean', 'repos[2].repo must match']) {
      assert.ok(f.some((x) => x.startsWith('deploy-watch.json: ') && x.includes(m)), `${m} in ${f.join('\n')}`);
    }
    fs.writeFileSync(bad, '{nope');
    assert.equal(rel(repo, ['check', '--config', bad]).result.findings.length, 1);
    // watch exits 3 / 64 on invocation errors
    s.srv.close();
    const r3 = await new Promise((done) => { const p = spawn(process.execPath, [REL, 'watch', '--config', bad]); let e = ''; let o = ''; p.stdout.on('data', (d) => { o += d; }); p.stderr.on('data', (d) => { e += d; }); p.on('close', (code) => done({ code, e, o })); });
    assert.equal(r3.code, 3); assert.match(r3.e, /^release config-invalid: deploy-watch\.json: /); assert.equal(r3.o, '');
    assert.equal((await s.run(['--only', 'nope'])).code, 64);
  } finally { s.srv.close(); }
});

test('watch: --dry-run runs deploy --dry-run, prints would deploy, touches no state and removes its worktree', async () => {
  const s = await wsetup();
  try {
    for (let i = 0; i < 2; i++) assert.equal((await s.run(['--dry-run'])).out, `${s.name} would deploy ${s.c2.slice(0, 7)}\n`);
    assert.equal(s.deploys(), 0);
    assert.ok(!fs.existsSync(path.join(s.stateDir, `${s.name}.json`)));
    assert.equal(s.worktrees().length, 1);
  } finally { s.srv.close(); }
});

test('watch: --json prints one envelope with an entry per repo', async () => {
  const s = await wsetup();
  try {
    const r = await s.run(['--json']);
    assert.equal(r.code, 0);
    assert.deepEqual(JSON.parse(r.out), { ok: true, result: { repos: [{ repo: s.name, outcome: 'deployed', sha: s.c2 }] } });
    assert.equal(JSON.parse((await s.run(['--json'])).out).result.repos[0].outcome, 'skipped');
    s.write({ paused: true });
    assert.equal(JSON.parse((await s.run(['--json'])).out).result.repos[0].outcome, 'paused');
    assert.equal(JSON.parse((await s.run(['--json', '--only', 'zzz'])).out).error.code, 'usage');
  } finally { s.srv.close(); }
});

test('watch: a deploy step echoing a secret never reaches watch stdout', async () => {
  const s = await wsetup({ secrets: true, steps: [['node', '-e', "console.error('leak ' + process.env.API_TOKEN); process.exit(4)"]] });
  try {
    const dir = secretsDir(s.name, 'API_TOKEN=abcd-1234-SECRET\n');
    const r = await s.run([], { HERMES_DEPLOY_SECRETS_DIR: dir });
    assert.match(r.out, /deploy failed/); assert.match(r.out, /leak \*\*\*/);
    assert.ok(!(r.out + r.err).includes('abcd-1234-SECRET'));
  } finally { s.srv.close(); }
});
