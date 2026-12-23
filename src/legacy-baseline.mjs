import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, realpathSync } from 'node:fs';
import { delimiter, isAbsolute, join, relative } from 'node:path';
import { TextDecoder } from 'node:util';
import { validateManifest, lintSigners } from '../profiles/ci-local/1.8.0/.standards/ci-local/ci.mjs';
import { planLegacy } from './legacy-plan.mjs';
import { planBlobs } from './plan-blobs.mjs';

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
function capture(root, commit, includeLocks, compare, treeOnly = false) {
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
    if (treeOnly) return compare ? compare(undefined, read, tree, object) : tree;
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
    const baseline = { commit, manifestOid, vendorOid, plan: planLegacy(parsed, vendorOid !== null) };
    if (!includeLocks) return baseline;
    const expected = new Set(Object.keys(baseline.plan.sources)
      .filter((name) => /^[a-z0-9][a-z0-9-]*(?![\s\S])/.test(name) && name !== 'generated')
      .map((name) => name + '.SHA256SUMS'));
    const locks = [];
    let total = 0;
    const suffix = Buffer.from('.SHA256SUMS');
    const vendorEntries = vendorOid === null ? Buffer.alloc(0) : read(['ls-tree', '-z', vendorOid]);
    let offset = 0;
    while (offset < vendorEntries.length) {
      const end = vendorEntries.indexOf(0, offset);
      const tab = vendorEntries.indexOf(9, offset);
      if (end < 0 || tab < offset || tab > end) throw new Error();
      const rawName = vendorEntries.subarray(tab + 1, end);
      if (rawName.subarray(-suffix.length).equals(suffix)) {
        if (locks.length === 64) throw new Error();
        const name = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(rawName);
        const [mode, type, oid] = vendorEntries.subarray(offset, tab).toString('ascii').split(' ');
        if (!['100644', '100755'].includes(mode) || type !== 'blob' || !oidPattern.test(oid)) throw new Error();
        const bytes = object(oid, 'blob');
        total += bytes.length;
        if (total > 8 * 1024 * 1024) throw new Error();
        locks.push({ name, oid, kind: name === 'generated.SHA256SUMS' ? 'generated'
          : expected.has(name) ? 'profile' : 'unexpected', entries: parseLock(bytes) });
      }
      offset = end + 1;
    }
    locks.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    const present = new Set(locks.map(({ name }) => name));
    const inventory = { baseline, locks, missing: [...expected].filter((name) => !present.has(name)).sort() };
    return compare ? compare(inventory, read, tree) : inventory;
  } catch {
    throw new Error(includeLocks ? 'Unable to capture legacy locks' : 'Unable to capture legacy baseline');
  }
}

/** Require a pristine checkout still pinned to the supplied migration commit. */
export function requireCleanBaseline(root, commit) {
  try {
    return capture(root, commit, false, (_, read) => {
      const pinned = Buffer.from(commit + '\n');
      const requireHead = () => {
        if (!read(['rev-parse', '--verify', 'HEAD']).equals(pinned)) throw new Error();
      };
      requireHead();
      if (read(['-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '-z',
        '--untracked-files=all', '--ignored=matching', '--ignore-submodules=none']).length) throw new Error();
      const entries = read(['ls-files', '-v', '-z']);
      let offset = 0;
      while (offset < entries.length) {
        const end = entries.indexOf(0, offset);
        // Inspect only the tag and framing; paths remain opaque bytes.
        if (end < offset + 3 || entries[offset] !== 72 || entries[offset + 1] !== 32) throw new Error();
        offset = end + 1;
      }
      requireHead();
      return true;
    }, true);
  } catch {
    throw new Error('Clean migration baseline required');
  }
}

/** Capture complete migration inputs from one pinned commit, without parsing content. */
export function captureInputs(root, commit) {
  try {
    return capture(root, commit, false, (_, read, tree, object) => {
      const entries = (oid) => {
        const bytes = read(['ls-tree', '-z', oid]);
        const result = [];
        let offset = 0;
        while (offset < bytes.length) {
          const end = bytes.indexOf(0, offset);
          const tab = bytes.indexOf(9, offset);
          if (end < 0 || tab < offset || tab > end) throw new Error();
          const header = /^(\d{6}) (blob|tree|commit) ([0-9a-f]{40})(?![\s\S])/.exec(
            bytes.subarray(offset, tab).toString('latin1'));
          const name = bytes.subarray(tab + 1, end).toString('latin1');
          if (!header || !name || name.includes('/')) throw new Error();
          result.push({ name, mode: header[1], type: header[2], oid: header[3] });
          offset = end + 1;
        }
        return result;
      };
      const select = (list, name) => {
        const matches = list.filter((entry) => entry.name === name);
        if (matches.length > 1) throw new Error();
        return matches[0];
      };
      const directory = (entry) => {
        if (!entry || entry.mode !== '040000' || entry.type !== 'tree') throw new Error();
        return entries(entry.oid);
      };
      let count = 0;
      let total = 0;
      const file = (entry, path) => {
        if (!entry || !scopePath(path) || entry.type !== 'blob' ||
            !['100644', '100755'].includes(entry.mode) || ++count > 512) throw new Error();
        const bytes = Buffer.from(object(entry.oid, 'blob'));
        total += bytes.length;
        if (total > 16 * 1024 * 1024) throw new Error();
        return { path, mode: entry.mode, bytes };
      };
      const top = entries(tree);
      const manifestEntry = select(top, '.standards.json');
      const manifest = manifestEntry ? file(manifestEntry, '.standards.json') : null;
      const suite = file(select(directory(select(top, 'ci')), 'suites.json'), 'ci/suites.json');
      const managed = [];
      const walk = (entry, path) => {
        if (!scopePath(path) || path.split('/').length > 32) throw new Error();
        if (entry.mode === '040000' && entry.type === 'tree') {
          const children = directory(entry);
          if (!children.length) throw new Error();
          const seen = new Set();
          for (const child of children) {
            if (seen.has(child.name)) throw new Error();
            seen.add(child.name);
            walk(child, path + '/' + child.name);
          }
        } else managed.push(file(entry, path));
      };
      const vendor = select(top, '.standards');
      if (vendor) {
        if (vendor.mode !== '040000' || vendor.type !== 'tree') throw new Error();
        walk(vendor, '.standards');
      }
      managed.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      planBlobs([...managed, ...(manifest ? [manifest] : []), suite], []);
      return { managed, manifest, suite };
    }, true);
  } catch {
    throw new Error('Unable to capture migration inputs');
  }
}

/** Compare pinned Git tree identities only; this supplies no gate evidence. */
export function sameRollbackTree(root, baselineCommit, restoredCommit) {
  try {
    const baselineTree = capture(root, baselineCommit, false, undefined, true);
    const restoredTree = capture(root, restoredCommit, false, undefined, true);
    return baselineTree === restoredTree;
  } catch {
    throw new Error('Unable to compare rollback trees');
  }
}

const scopePath = (path) => typeof path === 'string' && path.split('/').every((part) =>
  /^[A-Za-z0-9._-]+(?![\s\S])/.test(part) && part !== '.' && part !== '..' && !/^\.git$/i.test(part));

function scopeFields(value, fields) {
  if (!value || typeof value !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error();
  const keys = Reflect.ownKeys(value);
  if (keys.length !== fields.length || keys.some((key) =>
    !fields.includes(key) || !Object.prototype.propertyIsEnumerable.call(value, key))) throw new Error();
}

/** Compare the complete leaf delta of two pinned trees to an exact reviewed plan. */
export function matchesStagedScope(root, beforeCommit, afterCommit, plan) {
  try {
    if (!Array.isArray(plan)) throw new Error();
    const expected = new Map();
    const side = (value) => {
      if (value === null) return '000000 ' + '0'.repeat(40);
      scopeFields(value, ['mode', 'oid']);
      if (typeof value.mode !== 'string' || !['100644', '100755'].includes(value.mode) ||
          typeof value.oid !== 'string' || !oidPattern.test(value.oid) || /^0+$/.test(value.oid)) throw new Error();
      return value.mode + ' ' + value.oid;
    };
    for (let i = 0; i < plan.length; i++) {
      if (!Object.hasOwn(plan, i)) throw new Error();
      const record = plan[i];
      scopeFields(record, ['path', 'before', 'after']);
      if (!scopePath(record.path) || expected.has(record.path)) throw new Error();
      const before = side(record.before);
      const after = side(record.after);
      if (before === after) throw new Error();
      expected.set(record.path, [before, after]);
    }
    const afterTree = capture(root, afterCommit, false, undefined, true);
    return capture(root, beforeCommit, false, (_, read, beforeTree) => {
      const bytes = read(['diff-tree', '-r', '--raw', '-z', '--no-renames', '--no-ext-diff',
        '--no-textconv', '--no-abbrev', '--ignore-submodules=none', beforeTree, afterTree, '--']);
      let offset = 0;
      let matches = true;
      const seen = new Set();
      while (offset < bytes.length) {
        const end = bytes.indexOf(0, offset);
        if (end < 0) throw new Error();
        const header = /^:(\d{6}) (\d{6}) ([0-9a-f]{40}) ([0-9a-f]{40}) ([AMDT])$/.exec(
          bytes.subarray(offset, end).toString('latin1'));
        if (!header) throw new Error();
        offset = end + 1;
        const pathEnd = bytes.indexOf(0, offset);
        if (pathEnd < 0 || pathEnd === offset) throw new Error();
        // Latin-1 preserves every byte; the ASCII grammar rejects high bytes.
        const path = bytes.subarray(offset, pathEnd).toString('latin1');
        offset = pathEnd + 1;
        if (seen.has(path)) throw new Error();
        seen.add(path);
        const sides = [header[1] + ' ' + header[3], header[2] + ' ' + header[4]];
        const planned = expected.get(path);
        if (!scopePath(path) || !planned || sides.some((value, i) => value !== planned[i])) matches = false;
      }
      return matches && seen.size === expected.size;
    }, true);
  } catch {
    throw new Error('Unable to compare staged scope');
  }
}

/** Capture baseline evidence without inspecting vendor locks. */
export function captureLegacy(root, commit) {
  return capture(root, commit, false);
}

/** Inventory direct lock blobs at the same pinned baseline. */
export function captureLegacyLocks(root, commit) {
  return capture(root, commit, true);
}

function parseLock(bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    if (!text || text.startsWith('\uFEFF') || /[\x00-\x09\x0b-\x1f\x7f]/.test(text)) return null;
    const lines = (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
    const seen = new Set();
    const entries = [];
    for (const line of lines) {
      // sync.mjs SUMS_RE and safeRel, with the additional .git segment exclusion.
      const match = /^([0-9a-f]{64}) {2}(\S(?:.*\S)?)$/.exec(line);
      if (!match) return null;
      const [, sha256, path] = match;
      if (path.startsWith('/') || path.includes('\\') || /^[A-Za-z]:/.test(path) ||
          path.split('/').some((part) => part === '' || part === '.' || part === '..' || /^[.]git$/i.test(part)) ||
          seen.has(path)) return null;
      seen.add(path);
      entries.push({ path, sha256 });
    }
    return entries;
  } catch {
    return null;
  }
}

/** Compare lock evidence with raw payloads in the same immutable commit. */
export function compareLegacyPayload(root, commit) {
  return comparePayload(root, commit);
}

function comparePayload(root, commit, finish) {
  try {
    return capture(root, commit, true, (inventory, gitRead, rootTree) => {
      let calls = 0;
      const read = (args, input) => {
        if (++calls > 256) throw new Error();
        return gitRead(args, input);
      };
      const owners = new Map();
      for (const lock of inventory.locks) {
        for (const entry of lock.entries ?? []) {
          if (!owners.has(entry.path)) owners.set(entry.path, []);
          owners.get(entry.path).push({ name: lock.name, hash: entry.sha256 });
        }
      }
      if (owners.size > 1024) throw new Error();
      const trees = new Map();
      const treeEntries = (oid) => {
        if (trees.has(oid)) return trees.get(oid);
        const bytes = read(['ls-tree', '-z', oid]);
        const entries = [];
        let offset = 0;
        while (offset < bytes.length) {
          const end = bytes.indexOf(0, offset);
          const tab = bytes.indexOf(9, offset);
          if (end < 0 || tab < offset || tab > end) throw new Error();
          const header = /^(\d{6}) (blob|tree|commit) ([0-9a-f]{40})$/.exec(bytes.subarray(offset, tab).toString('ascii'));
          const name = bytes.subarray(tab + 1, end);
          if (!header || !name.length || name.includes(47)) throw new Error();
          entries.push({ mode: header[1], type: header[2], oid: header[3], name });
          offset = end + 1;
        }
        trees.set(oid, entries);
        return entries;
      };
      const isTree = (entry) => entry.mode === '040000' && entry.type === 'tree';
      const isRegular = (entry) => ['100644', '100755'].includes(entry.mode) && entry.type === 'blob';
      const excluded = new Set(inventory.locks.map(({ name }) => '.standards/' + name));
      const unclaimed = [];
      let leaves = 0;
      const pending = inventory.baseline.vendorOid ? [[inventory.baseline.vendorOid, '.standards/']] : [];
      while (pending.length) {
        const [oid, prefix] = pending.pop();
        for (const entry of treeEntries(oid)) {
          const name = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(entry.name);
          const path = prefix + name;
          if (isTree(entry)) pending.push([entry.oid, path + '/']);
          else {
            if (++leaves > 4096) throw new Error();
            if (!owners.has(path) && !excluded.has(path)) unclaimed.push(path);
          }
        }
      }
      const regular = [];
      const claims = [...owners.keys()].sort().map((path) => {
        const claiming = owners.get(path);
        const claim = { path, locks: claiming.map(({ name }) => name).sort(),
          conflict: claiming.length > 1, status: 'missing', sha256: null };
        let oid = rootTree;
        const parts = path.split('/');
        for (let i = 0; i < parts.length; i++) {
          const raw = Buffer.from(parts[i], 'utf8');
          const entry = treeEntries(oid).find(({ name }) => name.equals(raw));
          if (!entry) break;
          if (i < parts.length - 1) {
            if (!isTree(entry)) { claim.status = 'wrong-type'; break; }
            oid = entry.oid;
          } else if (!isRegular(entry)) claim.status = 'wrong-type';
          else regular.push({ claim, oid: entry.oid });
        }
        return claim;
      });
      if (regular.length) {
        const sizes = read(['cat-file', '--batch-check'], regular.map(({ oid }) => oid + '\n').join(''))
          .toString('ascii').split('\n');
        if (sizes.pop() !== '' || sizes.length !== regular.length) throw new Error();
        let total = 0;
        for (let i = 0; i < regular.length; i++) {
          const match = /^([0-9a-f]{40}) blob (0|[1-9][0-9]*)$/.exec(sizes[i]);
          if (!match || match[1] !== regular[i].oid) throw new Error();
          regular[i].size = Number(match[2]);
          total += regular[i].size;
          if (!Number.isSafeInteger(total) || total > 32 * 1024 * 1024) throw new Error();
        }
        for (let i = 0; i < regular.length;) {
          const group = [];
          let length = 0;
          while (i < regular.length) {
            const item = regular[i];
            const framed = item.size + `${item.oid} blob ${item.size}\n`.length + 1;
            if (framed > limit) throw new Error();
            if (length + framed > limit) break;
            length += framed;
            group.push(item);
            i++;
          }
          const output = read(['cat-file', '--batch'], group.map(({ oid }) => oid + '\n').join(''));
          let offset = 0;
          for (const { claim, oid, size } of group) {
            const header = Buffer.from(`${oid} blob ${size}\n`);
            if (!output.subarray(offset, offset + header.length).equals(header)) throw new Error();
            offset += header.length;
            const bytes = output.subarray(offset, offset + size);
            offset += size;
            if (bytes.length !== size || output[offset++] !== 10) throw new Error();
            claim.sha256 = createHash('sha256').update(bytes).digest('hex');
            claim.status = owners.get(claim.path).every(({ hash }) => hash === claim.sha256) ? 'match' : 'changed';
          }
          if (offset !== output.length) throw new Error();
        }
      }
      const payload = { inventory, claims, unclaimed: unclaimed.sort() };
      return finish ? finish(payload, gitRead, rootTree) : payload;
    });
  } catch {
    throw new Error('Unable to compare legacy payload');
  }
}

/** Inventory declarations only; no execution, authorization or trust inference. */
export function captureLegacyCi(root, commit) {
  return captureCi(root, commit);
}

function captureCi(root, commit, finish) {
  try {
    return comparePayload(root, commit, (payload, gitRead, rootTree) => {
      let calls = 0;
      const read = (args, input) => {
        if (++calls > 12) throw new Error();
        return gitRead(args, input);
      };
      const evidence = evidenceReader(read, rootTree);
      const ci = { payload, suites: evidence('ci/suites.json', true),
        signers: evidence('.standards/ci-local/allowed_signers.org', false) };
      return finish ? finish(ci, gitRead, rootTree) : ci;
    });
  } catch {
    throw new Error('Unable to capture legacy CI');
  }
}

// Shared byte evidence rules; callers supply their own bounded Git budget.
function evidenceReader(read, rootTree) {
  const trees = new Map();
  const entries = (oid) => {
    if (trees.has(oid)) return trees.get(oid);
    const bytes = read(['ls-tree', '-z', oid]);
    const result = [];
    let offset = 0;
    while (offset < bytes.length) {
      const end = bytes.indexOf(0, offset);
      const tab = bytes.indexOf(9, offset);
      if (end < 0 || tab < offset || tab > end) throw new Error();
      const header = /^(\d{6}) (blob|tree|commit) ([0-9a-f]{40})$/.exec(bytes.subarray(offset, tab).toString('ascii'));
      const name = bytes.subarray(tab + 1, end);
      if (!header || !name.length || name.includes(47)) throw new Error();
      result.push({ mode: header[1], type: header[2], oid: header[3], name });
      offset = end + 1;
    }
    trees.set(oid, result);
    return result;
  };
  const evidence = (path, suites) => {
    const result = suites === 'custom'
      ? { status: 'missing', mode: null, oid: null, sha256: null, bytes: null }
      : { status: 'missing', oid: null, sha256: null, text: null };
    let tree = rootTree;
    const parts = path.split('/');
    for (let i = 0; i < parts.length; i++) {
      const matches = entries(tree).filter(({ name }) => name.equals(Buffer.from(parts[i])));
      if (matches.length > 1) throw new Error();
      const entry = matches[0];
      if (!entry) return result;
      if (i < parts.length - 1) {
        if (entry.mode !== '040000' || entry.type !== 'tree') {
          result.status = 'wrong-type';
          return result;
        }
        tree = entry.oid;
        continue;
      }
      if (!['100644', '100755'].includes(entry.mode) || entry.type !== 'blob') {
        result.status = 'wrong-type';
        return result;
      }
      const output = read(['cat-file', '--batch'], entry.oid + '\n');
      const newline = output.indexOf(10);
      const header = /^([0-9a-f]{40}) blob (0|[1-9][0-9]*)$/.exec(output.subarray(0, newline).toString('ascii'));
      if (newline < 0 || !header || header[1] !== entry.oid) throw new Error();
      const size = Number(header[2]);
      if (output.length !== newline + 1 + size + 1 || output.at(-1) !== 10) throw new Error();
      const bytes = output.subarray(newline + 1, -1);
      result.oid = entry.oid;
      result.sha256 = createHash('sha256').update(bytes).digest('hex');
      if (suites === 'custom') {
        result.status = 'present';
        result.mode = entry.mode;
        result.bytes = Buffer.from(bytes);
        return result;
      }
      result.status = 'malformed';
      try {
        result.text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
        if (result.text.startsWith('\uFEFF') || result.text.includes('\0')) return result;
        if (suites === 'guidance') result.status = 'present';
        else if (suites) {
          const manifest = parseManifest(bytes);
          if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) ||
              typeof manifest.schema !== 'string') return result;
          if (manifest.schema !== 'ci-local/1') result.status = 'unsupported';
          else if (validateManifest(manifest).length === 0) result.status = 'declared';
        } else if (result.text.split(/\r?\n/).some((line) => line.trim() && !line.trim().startsWith('#')) &&
            lintSigners(result.text).length === 0) result.status = 'declared';
      } catch { /* Invalid text or lint findings remain private malformed evidence. */ }
      return result;
    }
  };
  return evidence;
}

/** Fixed private guidance inventory; presence implies neither use nor authority. */
export function captureLegacyGuidance(root, commit) {
  return captureGuidance(root, commit);
}

function captureGuidance(root, commit, finish) {
  try {
    return captureCi(root, commit, (ci, gitRead, rootTree) => {
      let calls = 0;
      const read = (args, input) => {
        if (++calls > 16) throw new Error();
        return gitRead(args, input);
      };
      // Four tree reads and nine blob reads at most, independently of CI capture.
      const evidence = evidenceReader(read, rootTree);
      const files = [
        'AGENTS.md', 'CLAUDE.md', '.standards/CONTEXT.md',
        '.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS',
        '.github/PULL_REQUEST_TEMPLATE.md', 'PULL_REQUEST_TEMPLATE.md',
        'docs/PULL_REQUEST_TEMPLATE.md',
      ].map((path) => ({ path, ...evidence(path, 'guidance') }));
      const guidance = { ci, files };
      return finish ? finish(guidance, gitRead, rootTree) : guidance;
    });
  } catch {
    throw new Error('Unable to capture legacy guidance');
  }
}

/** Capture only explicitly named private custom files, without executing them. */
export function captureLegacyCustom(root, commit, paths) {
  try {
    if (!Array.isArray(paths) || paths.length > 16) throw new Error();
    const snapshot = [];
    for (let i = 0; i < paths.length; i++) {
      if (!Object.hasOwn(paths, i)) throw new Error();
      const path = paths[i];
      if (typeof path !== 'string') throw new Error();
      const parts = path.split('/');
      if (parts.length > 4 || parts.some((part) =>
        !/^[A-Za-z0-9._-]{1,100}(?![\s\S])/.test(part) ||
        part === '.' || part === '..' || part.endsWith('.') || /^\.git$/i.test(part))) throw new Error();
      snapshot.push(path);
    }
    if (new Set(snapshot).size !== snapshot.length) throw new Error();
    snapshot.sort();
    return captureGuidance(root, commit, (guidance, gitRead, rootTree) => {
      let calls = 0;
      let total = 0;
      const read = (args, input) => {
        if (++calls > 65) throw new Error();
        return gitRead(args, input);
      };
      const evidence = evidenceReader(read, rootTree);
      const files = snapshot.map((path) => {
        const record = { path, ...evidence(path, 'custom') };
        total += record.bytes?.length ?? 0;
        if (total > 8388608) throw new Error();
        return record;
      });
      return { guidance, files };
    });
  } catch {
    throw new Error('Unable to capture legacy custom files');
  }
}

/** Public discrepancy codes only; every baseline still needs manual review. */
export function summarizeLegacy(root, commit) {
  try {
    const { ci, files } = captureLegacyGuidance(root, commit);
    const { payload } = ci;
    const { inventory } = payload;
    const { baseline } = inventory;
    const reasons = new Set([
      'live-rules-unverified', 'custom-config-unverified', 'release-unverified',
    ]);
    if (baseline.manifestOid === null) reasons.add('manifest-missing');
    if (baseline.vendorOid === null) reasons.add('vendor-missing');
    if (baseline.plan.status === 'review') reasons.add('mapping-review');
    if (inventory.missing.length) reasons.add('lock-missing');
    for (const lock of inventory.locks) {
      if (lock.kind === 'unexpected') reasons.add('lock-unexpected');
      if (lock.entries === null) reasons.add('lock-malformed');
    }
    for (const claim of payload.claims) {
      if (claim.conflict) reasons.add('payload-conflict');
      if (claim.status !== 'match') reasons.add(`payload-${claim.status}`);
    }
    if (payload.unclaimed.length) reasons.add('payload-unclaimed');
    for (const name of ['suites', 'signers']) {
      if (ci[name].status !== 'declared') reasons.add(`${name}-${ci[name].status}`);
    }
    for (const file of files) {
      if (file.status !== 'present') reasons.add(`guidance-${file.status}`);
    }
    return { status: 'review', reasons: [...reasons].sort() };
  } catch {
    throw new Error('Unable to summarize legacy baseline');
  }
}
