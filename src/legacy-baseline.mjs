import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, realpathSync } from 'node:fs';
import { delimiter, isAbsolute, join, relative } from 'node:path';
import { TextDecoder } from 'node:util';
import { planLegacy } from './legacy-plan.mjs';

const oidPattern = /^[0-9a-f]{40}(?![\s\S])/;
const limit = 4 * 1024 * 1024;

// JSON.parse defines syntax and values. This second, iterative pass checks names
// before any last-wins object could be handed to the planner.
function parseManifest(bytes) {
  try {
    const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const value = JSON.parse(source);
    const stack = [];
    const tokens = /"(?:[^"\\]|\\[\s\S])*"|[{}\[\],:]/g;
    for (const [token] of source.matchAll(tokens)) {
      const current = stack.at(-1);
      if (token === '{') stack.push({ keys: new Set(), key: true });
      else if (token === '[') stack.push(null);
      else if (token === '}' || token === ']') stack.pop();
      else if (token === ',' && current) current.key = true;
      else if (token === ':' && current) current.key = false;
      else if (token.startsWith('"') && current?.key) {
        const name = JSON.parse(token);
        if (current.keys.has(name)) return null;
        current.keys.add(name);
      }
    }
    return value;
  } catch {
    return null;
  }
}

/** Capture internal legacy evidence from one immutable SHA-1 commit. */
export function captureLegacy(root, commit) {
  try {
    if (typeof root !== 'string' || !isAbsolute(root) ||
        typeof commit !== 'string' || !oidPattern.test(commit)) throw new Error();
    const canonicalRoot = realpathSync(root);
    if (!lstatSync(root).isDirectory() || !lstatSync(join(root, '.git')).isDirectory()) throw new Error();
    accessSync(root, constants.R_OK | constants.X_OK);
    accessSync(join(root, '.git'), constants.R_OK | constants.X_OK);

    // Never search relative PATH entries or run a binary inside the input repo.
    let git;
    for (const directory of (process.env.PATH ?? '').split(delimiter)) {
      if (!isAbsolute(directory)) continue;
      try {
        const candidate = realpathSync(join(directory, 'git'));
        const rel = relative(canonicalRoot, candidate);
        if (rel === '' || (!rel.startsWith('..' + '/') && rel !== '..' && !isAbsolute(rel))) continue;
        accessSync(candidate, constants.X_OK);
        git = candidate;
        break;
      } catch { /* Try the next trusted host PATH entry. */ }
    }
    if (!git) throw new Error();
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
    Object.assign(env, { GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' });
    const read = (args, input) => {
      const result = spawnSync(git, ['--no-replace-objects', '--git-dir=' + join(canonicalRoot, '.git'),
        '--work-tree=' + canonicalRoot, ...args], {
        cwd: canonicalRoot, env, input, encoding: null, timeout: 10_000,
        maxBuffer: limit, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'pipe'],
      });
      if (result.error || result.status !== 0 || result.signal || result.stdout.length > limit) throw new Error();
      return result.stdout;
    };
    if (read(['rev-parse', '--is-bare-repository']).toString() !== 'false\n' ||
        read(['rev-parse', '--show-object-format']).toString() !== 'sha1\n' ||
        read(['rev-parse', '--is-shallow-repository']).toString() !== 'false\n') throw new Error();
    const object = (oid, type) => {
      const output = read(['cat-file', '--batch'], oid + '\n');
      const newline = output.indexOf(10);
      const header = output.subarray(0, newline).toString('ascii').split(' ');
      if (newline < 0 || header.length !== 3 || header[0] !== oid || header[1] !== type ||
          !/^(0|[1-9][0-9]*)$/.test(header[2])) throw new Error();
      const size = Number(header[2]);
      if (output.length !== newline + 1 + size + 1 || output.at(-1) !== 10) throw new Error();
      return output.subarray(newline + 1, -1);
    };
    const commitBytes = object(commit, 'commit');
    const tree = /^tree ([0-9a-f]{40})\n/.exec(commitBytes.toString('ascii'))?.[1];
    if (!tree) throw new Error();
    let manifestOid = null;
    let vendorOid = null;
    const entries = read(['ls-tree', '-z', tree]);
    let start = 0;
    while (start < entries.length) {
      const end = entries.indexOf(0, start);
      const tab = entries.indexOf(9, start);
      if (end < 0 || tab < start || tab > end) throw new Error();
      const name = entries.subarray(tab + 1, end);
      const manifest = name.equals(Buffer.from('.standards.json'));
      const vendor = name.equals(Buffer.from('.standards'));
      if (manifest || vendor) {
        const [mode, type, oid] = entries.subarray(start, tab).toString('ascii').split(' ');
        if (!oidPattern.test(oid) || (manifest ? !['100644', '100755'].includes(mode) || type !== 'blob'
          : mode !== '040000' || type !== 'tree')) throw new Error();
        if (manifest) manifestOid = oid;
        else vendorOid = oid;
      }
      start = end + 1;
    }
    const parsed = manifestOid === null ? undefined : parseManifest(object(manifestOid, 'blob'));
    return { commit, manifestOid, vendorOid, plan: planLegacy(parsed, vendorOid !== null) };
  } catch {
    throw new Error('Unable to capture legacy baseline');
  }
}
