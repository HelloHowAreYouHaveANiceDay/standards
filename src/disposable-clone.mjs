import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function ordinaryGit(root) {
  const stat = fs.lstatSync(path.join(root, '.git'));
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error();
}

/** Inspect an isolated, unpopulated clone during a synchronous, bounded lifetime. */
export function withDisposableClone(root, commit, inspect) {
  let owned;
  try {
    if (typeof root !== 'string' || !path.isAbsolute(root)
      || fs.realpathSync.native(root) !== root || !fs.statSync(root).isDirectory()
      || typeof commit !== 'string' || commit.length !== 40 || !/^[0-9a-f]{40}$/.test(commit)
      || typeof inspect !== 'function') throw new Error();
    ordinaryGit(root);
    const temp = fs.realpathSync.native(os.tmpdir());
    const relative = path.relative(root, temp);
    if (relative === '' || (!path.isAbsolute(relative)
      && relative !== '..' && !relative.startsWith(`..${path.sep}`))) throw new Error();
    const env = Object.fromEntries(Object.entries(process.env)
      .filter(([name]) => !name.toUpperCase().startsWith('GIT_')));
    Object.assign(env, {
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_SYSTEM: os.devNull,
      GIT_CONFIG_GLOBAL: os.devNull, GIT_TERMINAL_PROMPT: '0',
      GIT_NO_REPLACE_OBJECTS: '1', GIT_OPTIONAL_LOCKS: '0',
    });
    const git = (cwd, args) => execFileSync('git', [
      '-c', 'core.hooksPath=' + os.devNull,
      '-c', 'protocol.allow=never', '-c', 'protocol.file.allow=always',
      '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args,
    ], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], encoding: 'utf8',
      timeout: 30_000, maxBuffer: 16 * 1024 * 1024 });
    if (git(root, ['rev-parse', '--verify', 'HEAD']).trim() !== commit) throw new Error();
    owned = fs.mkdtempSync(path.join(temp, 'migration-clone-'));
    const destination = path.join(owned, 'clone');
    git(root, ['clone', '--no-local', '--no-checkout', '--no-recurse-submodules',
      '--no-tags', '--template=', '--', root, destination]);
    const clone = fs.realpathSync.native(destination);
    ordinaryGit(clone);
    if (git(clone, ['rev-parse', '--verify', 'HEAD']).trim() !== commit
      || git(clone, ['cat-file', '-t', commit]).trim() !== 'commit') throw new Error();
    // lstat also rejects a dangling symlink at the alternates path.
    try {
      fs.lstatSync(path.join(clone, '.git', 'objects', 'info', 'alternates'));
      throw new Error();
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const result = inspect(clone, commit);
    if (result != null && typeof result.then === 'function') throw new Error();
    return result;
  } catch {
    throw new Error('Unable to prepare migration clone');
  } finally {
    if (owned !== undefined) {
      try {
        fs.rmSync(owned, { recursive: true, force: true });
      } catch {
        throw new Error('Unable to prepare migration clone');
      }
    }
  }
}
