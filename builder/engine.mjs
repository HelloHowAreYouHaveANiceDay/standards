// Host control plane. The executable supplies this module on stdin. Only
// hash-matched releases from the protected default branch run as ci-local.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const releases = new Map([
  ['f43e2d5cf5b65f0697a16fe0b80415a02aa09d155db96ec4d5d56b1bfe969934', '1.8.0'],
  ['5f7888c49c46a1a3f04dbb17d01aba392a718e622bc0ad3e80780b70838c4952', '1.9.0'],
]);
const { verb, args, dir } = JSON.parse(process.argv[2]);
const platform = { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform];
const sha = (b) => createHash('sha256').update(b).digest('hex');
const config = path.join(dir, 'host.json');
const ciPath = '.standards/ci-local/ci.mjs';
const manifest = 'ci/suites.json';
const signers = '.standards/ci-local/allowed_signers.org';
const file = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
class Failure extends Error {}
function check(ok, message) {
  if (!ok) throw new Failure(message);
}
const join = path.join;
const host = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GH_PROMPT_DISABLED: '1',
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'core.hooksPath',
  GIT_CONFIG_VALUE_0: path.join(dir, 'no-hooks'),
};
// Native Windows OpenSSH needs ProgramData even for offline -Y verify.
// Minimal process hosts can omit it. Keep the fallback controller-only.
if (platform === 'windows' && !process.env.ProgramData && process.env.SystemRoot) {
  const data = join(path.parse(process.env.SystemRoot).root, 'ProgramData');
  if (fs.statSync(data, { throwIfNoEntry: false })?.isDirectory()) host.ProgramData = data;
}
function spawn(bin, argv, cwd, env = host, timeout = 120000) {
  return spawnSync(bin, argv, {
    cwd,
    env,
    timeout,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    encoding: 'utf8',
  });
}
function command(bin, argv, cwd) {
  const r = spawn(bin, argv, cwd);
  check(r.status === 0, bin + ' ' + argv[0] + ' failed. Check enrollment, network and repository access.');
  return r.stdout.trim();
}
const git = (cwd, ...argv) => command('git', argv, cwd);
const gh = (...argv) => command('gh', argv, dir);
const isFile = (p) =>
  typeof p === 'string' && path.isAbsolute(p) && fs.statSync(p, { throwIfNoEntry: false })?.isFile();
function enrollment() {
  if (!fs.existsSync(config)) return { repositories: [], mode: 'disabled' };
  const c = file(config);
  check(
    ['inspect', 'local', 'isolated', 'signed'].includes(c.mode) &&
      Array.isArray(c.repositories) &&
      c.repositories.every((s) => typeof s === 'string' && /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(s)),
    'Invalid host enrollment',
  );
  if (c.ghConfigDir) {
    check(
      path.isAbsolute(c.ghConfigDir) && fs.statSync(c.ghConfigDir).isDirectory(),
      'Invalid GitHub CLI profile directory',
    );
    host.GH_CONFIG_DIR = c.ghConfigDir;
  }
  if (c.mirror)
    check(path.isAbsolute(c.mirror) && c.repositories.length === 1, 'Offline mirror requires one repository');
  if (c.mode === 'signed') {
    check(
      /^[a-zA-Z0-9_.-]+@[a-zA-Z0-9_-]+$/.test(c.signer) && isFile(c.key),
      'Signed mode requires a signer and private key',
    );
  }
  if (c.windowsProbe)
    check(platform === 'windows' && c.mode === 'inspect' && c.windowsProbe === true, 'Invalid Windows probe');
  if (c.mode === 'signed' || c.mode === 'isolated' || c.windowsProbe) {
    check(isFile(c.executor), 'Isolated executor required');
    check(
      typeof c.executorSha256 === 'string' && sha(fs.readFileSync(c.executor)) === c.executorSha256,
      'Executor pin mismatch',
    );
  }
  if (c.windowsToolkit) {
    check(
      platform === 'windows' &&
        c.mode === 'isolated' &&
        path.isAbsolute(c.windowsToolkit) &&
        fs.lstatSync(c.windowsToolkit).isDirectory(),
      'The Windows toolkit is for isolated previews only',
    );
  }
  return c;
}
function resolve(c) {
  const { repo, pr } = args;
  if (c.mirror) {
    const oid = (ref) => git(dir, 'ls-remote', '--exit-code', c.mirror, ref).split(/\s/)[0];
    return { head: oid('refs/pull/' + pr + '/head'), base: oid('refs/heads/main'), branch: 'main' };
  }
  const v = JSON.parse(
    gh(
      'api',
      'repos/' + repo + '/pulls/' + pr,
      '--jq',
      '{head:.head.sha,base:.base.sha,branch:.base.ref,defaultBranch:.base.repo.default_branch,state,source:.head.repo.full_name,target:.base.repo.full_name}',
    ),
  );
  check(
    v.state === 'open' &&
      v.source?.toLowerCase() === repo.toLowerCase() &&
      v.target?.toLowerCase() === repo.toLowerCase(),
    'Requires an open same-repository pull request',
  );
  check(
    v.branch === v.defaultBranch && /^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(v.branch),
    'Requires the default base branch',
  );
  return { head: v.head, base: v.base, branch: v.branch };
}
function writeJSON(p, v) {
  const tmp = p + '.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(v) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, p);
}

// Only the two pinned releases above are supported. In both, Git observation
// uses argv + cwd, probes omit cwd and every setup/suite uses shell + cwd.
// Keep git and the evidence directory in the controller. Forward the other
// launches to a host-owned isolation boundary with a separate writable clone.
function executorBridge() {
  const { syncBuiltinESMExports } = require('node:module');
  const cp = require('node:child_process');
  const spawn = cp.spawnSync;
  const { executor, work } = JSON.parse(process.env.BUILDER_EXECUTOR);
  cp.spawnSync = (program, argv, options) => {
    if (program === 'git' && options.cwd && !options.shell) return spawn(program, argv, options);
    const env = Object.fromEntries(
      Object.entries(options.env).filter(([k]) => /^CI_(PORT_BASE_\d+|(LOCAL_)?(SUITE|ATTEMPT))$/.test(k)),
    );
    const message = {
      version: 1,
      kind: options.cwd ? 'command' : 'probe',
      work,
      program,
      argv,
      env,
      timeout: options.timeout,
    };
    const result = spawn(executor, [], {
      input: JSON.stringify(message),
      encoding: 'utf8',
      windowsHide: true,
      timeout: options.timeout + 15000,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error || result.signal || result.status === null || result.status > 1)
      throw Error('isolation executor failed');
    return result;
  };
  syncBuiltinESMExports();
}
function workerEnvironment(root) {
  const env = {};
  for (const [k, v] of Object.entries(process.env))
    if (
      /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|PROGRAMFILES.*|SYSTEMDRIVE|NUMBER_OF_PROCESSORS|LANG|LC_ALL|RUSTUP_HOME|RUSTUP_TOOLCHAIN|GOROOT)$/i.test(
        k,
      )
    )
      env[k] = v;
  const home = join(root, 'home');
  fs.mkdirSync(home, { recursive: true });
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    TEMP: home,
    TMP: home,
    TMPDIR: home,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(home, 'empty.gitconfig'),
    GIT_TERMINAL_PROMPT: '0',
  };
}

function windowsWorker(c, root, kind, program) {
  const work = join(root, 'worker');
  const result = spawnSync(c.executor, [], {
    cwd: root,
    env: workerEnvironment(root),
    input: JSON.stringify({ version: 1, kind, program, argv: [], env: {}, work, timeout: 15000 }),
    windowsHide: true,
    timeout: 30000,
  });
  return result.status;
}

function probeWindows(c) {
  const root = fs.mkdtempSync(join(os.tmpdir(), 'bim-builder-'));
  try {
    for (const name of ['worker', 'toolkit']) fs.mkdirSync(join(root, name));
    const code = windowsWorker(c, root, 'probe', 'type nul > nul');
    return {
      backend: 'windows-appcontainer',
      nul: code === 0 ? 'available' : code === 1 ? 'unavailable' : 'probe_failed',
      publication: 'disabled',
    };
  } finally {
    if (fs.existsSync(join(root, 'container.id')))
      check(windowsWorker(c, root, 'cleanup') === 0, 'Container probe cleanup failed');
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

function build(c, root) {
  const { repo, pr } = args;
  const ref = 'refs/pull/' + pr + '/head';
  const target = resolve(c);
  const { head, base, branch } = target;
  check(
    [head, base].every((id) => /^[0-9a-f]{40}$/.test(id)),
    'Invalid repository identity',
  );
  check(!args.head || args.head === head, 'PR head changed');
  const remote = c.mirror || 'https://github.com/' + repo + '.git';
  const control = join(root, 'control');
  fs.mkdirSync(control);
  const g = (...a) => git(control, ...a);
  g('init', '--quiet');
  g('config', 'core.autocrlf', 'false');
  g('remote', 'add', 'origin', remote);
  if (!c.mirror) {
    // Use the enrolled GitHub CLI identity for HTTPS without writing tokens.
    g('config', 'credential.https://github.com.helper', '');
    g('config', '--add', 'credential.https://github.com.helper', '!gh auth git-credential');
  }
  const upstream = 'refs/remotes/origin/' + branch;
  g(
    'fetch',
    '--quiet',
    '--no-tags',
    'origin',
    '+refs/heads/' + branch + ':' + upstream,
    '+' + ref + ':refs/builder/head',
  );
  check(
    g('rev-parse', upstream) === base && g('rev-parse', 'refs/builder/head') === head,
    'Pull request moved during fetch',
  );
  const tree = g('rev-parse', head + '^{tree}');
  const source = spawn('git', ['show', base + ':' + ciPath], control);
  check(source.status === 0, 'No protected ci-local policy');
  const contents = source.stdout;
  const version = releases.get(sha(contents));
  check(version, 'Unsupported protected ci-local release');
  const script = join(root, 'ci.mjs');
  fs.writeFileSync(script, contents);
  const id = { repo: repo.toLowerCase(), pr, head, base, tree, platform, version };
  const state = join(
    dir,
    'state',
    sha(JSON.stringify([id, c.mode, c.signer, c.executorSha256, c.mirror])) + '.json',
  );
  const evidence = 'refs/ci/' + tree;
  const policyChanged = !!g('diff', '--name-only', base, head, '--', manifest, '.standards/ci-local');
  const ci = (op, extra = [], env = host, preload = []) => {
    const r = spawn(
      process.execPath,
      [
        ...preload,
        script,
        op,
        ...extra,
        '--root',
        control,
        '--sha',
        head,
        '--default-branch',
        upstream,
        '--json',
      ],
      root,
      env,
      op === 'run' ? 3600000 : 120000,
    );
    let reply;
    try {
      reply = JSON.parse(r.stdout);
    } catch {
      throw new Failure('ci-local ' + op + ' failed or timed out');
    }
    check(reply.ok, 'ci-local ' + op + ' failed (' + (reply.error?.code || 'error') + ')');
    return reply.result;
  };
  const current = () => {
    const now = resolve(c);
    check(
      now.head === head && now.base === base && now.branch === branch,
      'Pull request moved. No further publication.',
    );
  };
  const verify = () => ci('verify');
  if (verb === 'inspect') {
    const m = JSON.parse(g('show', base + ':' + manifest));
    return {
      ...id,
      mode: c.mode,
      policyChanged,
      suites: m.suites.filter((s) => !s.os || s.os === 'any' || s.os === platform).map((s) => s.id),
      toolchain: { ...m.toolchain, ...m.toolchain_os?.[platform] },
    };
  }
  if (verb === 'verify' || verb === 'status') {
    const evidence = verify();
    const native = ci('verify', ['--os', platform]);
    current();
    const result = {
      ...id,
      evidence,
      native: {
        verdict: native.verdict,
        missing_os: native.missing_os,
        reasons: native.reasons,
        records: native.records.filter((r) => r.os === platform),
      },
    };
    if (verb === 'status') result.attempt = fs.existsSync(state) ? file(state) : null;
    return result;
  }
  check(['signed', 'isolated', 'local'].includes(c.mode), 'Host is inspection-only');
  check(!policyChanged, 'CI policy changed. Requires independent review.');
  check(g('ls-tree', head, '--', manifest).startsWith('100644 blob '), 'Expected a regular suite manifest');
  fs.mkdirSync(path.dirname(state), { recursive: true });
  if (fs.existsSync(state)) {
    const previous = file(state);
    if (previous.phase === 'complete' && c.mode !== 'isolated') {
      if (previous.published) {
        const evidence = verify();
        check(
          evidence.records.some(
            (r) => r.signer === c.signer && r.os === platform && r.outcome === previous.outcome,
          ),
          'Published record changed. Reconcile before retrying.',
        );
        current();
        return { ...previous, verdict: evidence.verdict, reused: true };
      }
      return { ...previous, reused: true };
    }
    check(
      !['signing', 'publishing', 'posting', 'running'].includes(previous.phase),
      'Previous attempt interrupted. Reconcile before retrying.',
    );
  }
  const remember = (phase, fields = {}) => {
    const v = { ...id, mode: c.mode, phase, ...fields };
    writeJSON(state, v);
    return v;
  };
  const out = join(root, 'results');
  const clean = workerEnvironment(root);
  const preload = [];
  const signer = c.mode === 'signed' ? c.signer : 'local@preview';
  if (c.mode === 'signed') {
    const allowed = g('show', base + ':' + signers);
    check(
      allowed.split('\n').some((line) => line.split(/\s+/)[0].split(',').includes(signer)),
      'Signer not enrolled on default branch',
    );
  }
  if (c.mode === 'signed' || c.mode === 'isolated') {
    const work = join(root, 'worker');
    git(root, 'clone', '--quiet', '--no-local', '--no-checkout', control, work);
    git(work, 'fetch', '--quiet', 'origin', upstream + ':' + upstream, 'refs/builder/head');
    git(work, 'config', 'core.autocrlf', 'false');
    git(work, 'checkout', '--quiet', '--detach', head);
    git(work, 'remote', 'remove', 'origin');
    git(work, 'update-ref', upstream, base);
    if (c.windowsToolkit) {
      // Copy only operator-staged ordinary files. Never give the worker an ACL on the source.
      fs.cpSync(c.windowsToolkit, join(root, 'toolkit'), {
        recursive: true,
        filter(p) {
          const stat = fs.lstatSync(p);
          check(stat.isDirectory() || stat.isFile(), 'Unsupported toolkit entry');
          return true;
        },
      });
      const probe = windowsWorker(c, root, 'probe', 'type nul > nul');
      check(
        probe === 0,
        probe === 1
          ? 'Windows AppContainer cannot use NUL. Host preflight failed. No suite ran.'
          : 'Windows AppContainer startup failed. No suite ran.',
      );
    }
    const bridge = join(root, 'bridge.cjs');
    fs.writeFileSync(bridge, '(' + executorBridge.toString() + ')()');
    clean.BUILDER_EXECUTOR = JSON.stringify({ executor: c.executor, work });
    preload.push('--require', bridge);
  }
  g('checkout', '--quiet', '--detach', head);
  const cliArgs = ['--signer', signer, '--out', out];
  ci('run', [...cliArgs, '--preflight'], clean, preload);
  current();
  remember('running');
  const run = ci('run', cliArgs, clean, preload);
  current();
  const summary = { outcome: run.outcome, suites: run.suites };
  if (c.mode !== 'signed') return remember('complete', { ...summary, published: false });
  const record = join(out, 'record.' + platform + '.' + signer.split('@')[1] + '.json');
  const rec = file(record);
  check(
    rec.commit === head &&
      rec.tree === tree &&
      rec.signer === signer &&
      rec.os === platform &&
      rec.ci_local_version === version &&
      rec.outcome === run.outcome,
    'Invalid observed record identity',
  );
  current();
  remember('signing', summary);
  ci('sign', [record, '--key', c.key]);
  const allow = join(root, 'allowed');
  fs.writeFileSync(allow, g('show', base + ':' + signers) + '\n');
  const sig = spawnSync(
    'ssh-keygen',
    ['-Y', 'verify', '-f', allow, '-I', signer, '-n', 'ci-result@hhay', '-s', record + '.sig'],
    { cwd: root, env: host, input: fs.readFileSync(record), windowsHide: true },
  );
  check(sig.status === 0, 'Signature not accepted by protected signer policy');
  current();
  remember('publishing', summary);
  const pub = ci('publish', [record]);
  check(
    pub.pushed && g('ls-remote', '--exit-code', 'origin', evidence).split(/\s/)[0] === pub.commit,
    'Evidence publication needs reconciliation',
  );
  const checked = verify();
  const native = ci('verify', ['--os', platform]);
  check(
    native.records.some(
      (r) =>
        r.signer === signer && r.os === platform && r.outcome === rec.outcome && r.created === rec.created,
    ),
    'Published evidence was not accepted. Reconcile this attempt.',
  );
  current();
  if (!c.mirror) {
    remember('posting', summary);
    const token = gh('auth', 'token', '--hostname', 'github.com');
    check(ci('status', ['--repo', repo], { ...host, GH_TOKEN: token }).posted, 'Status not confirmed');
  }
  return remember('complete', {
    ...summary,
    published: true,
    posted: !c.mirror,
    verdict: checked.verdict,
    native_verdict: native.verdict,
  });
}

function main() {
  check(
    platform && Number(process.versions.node.split('.')[0]) >= 20,
    'Node 20+ and a supported native host required',
  );
  const c = enrollment();
  const info = {
    platform,
    arch: os.arch(),
    mode: c.mode,
    ci_local: [...releases.values()],
    repositories: c.repositories.length,
  };
  if (verb === 'capabilities') return info;
  if (verb === 'doctor') {
    const tools = ['git', 'node', 'ssh-keygen', ...(!c.mirror ? ['gh'] : [])];
    const missing = tools.filter(
      (t) => spawn(t, t === 'ssh-keygen' ? ['-?'] : ['--version'], os.tmpdir()).error,
    );
    const authenticated = c.mirror
      ? null
      : spawn('gh', ['auth', 'status', '--active', '--hostname', 'github.com'], os.tmpdir()).status === 0;
    return {
      ...info,
      ok: !missing.length && authenticated !== false && c.mode !== 'disabled' && c.repositories.length > 0,
      missing,
      authenticated,
      worker: c.windowsProbe || c.windowsToolkit ? probeWindows(c) : undefined,
    };
  }
  check(
    c.repositories.some((r) => r.toLowerCase() === args.repo.toLowerCase()),
    'Repository not enrolled',
  );
  let lock;
  if (verb === 'run') {
    lock = join(dir, 'run.lock');
    try {
      fs.mkdirSync(lock);
    } catch {
      throw new Failure('Host busy or interrupted. Check status before retrying.');
    }
  }
  let root;
  try {
    root = fs.mkdtempSync(join(os.tmpdir(), 'bim-builder-'));
    return build(c, root);
  } finally {
    if (root && c.windowsToolkit && fs.existsSync(join(root, 'container.id'))) {
      check(windowsWorker(c, root, 'cleanup') === 0, 'Container cleanup failed. Reconcile the host lock.');
    }
    if (root) fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    if (lock) fs.rmdirSync(lock);
  }
}
try {
  console.log(JSON.stringify({ value: main() }));
} catch (e) {
  console.log(
    JSON.stringify({
      error: e instanceof Failure ? e.message : 'Builder failed. Check host enrollment and tools.',
    }),
  );
}
