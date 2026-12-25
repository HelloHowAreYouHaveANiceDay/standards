import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fixedOutputs = new Set(['ci/standards-inputs.json', '.standards.json', '.standards/lock.json', 'ci/suites.json']);
const modules = ['verify-installed', 'verify-lock', 'inventory', 'collect', 'resolve',
  'plan-manifest', 'plan-blobs', 'profile-commands'];
const git = (dir, ...args) => execFileSync('git', ['--no-optional-locks', '-C', dir, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
function safe(name) {
  if (typeof name !== 'string' || !name || name.includes('\\') || name.includes('\0')
    || name.split('/').some((part) => !part || part === '.' || part === '..' || part.toLowerCase() === '.git')
    || path.isAbsolute(name)) throw new Error(`unsafe path: ${name}`);
  return name;
}
function sums(bytes, name) {
  return bytes.toString().trimEnd().split('\n').map((line) => {
    const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
    if (!match) throw new Error(`invalid sums: ${name}`);
    return { sha256: match[1], path: safe(match[2]) };
  });
}

function componentName(id) {
  if (['go-base', 'go-strict'].includes(id)) return 'go';
  if (['astro-ts', 'ts-base', 'react-ts', 'next-ts', 'vue-ts'].includes(id)) return 'typescript';
  return id;
}

// Locate suite objects in the original JSON text, including nested values.
function suiteRanges(text, candidate) {
  const stack = [], ranges = [];
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
    if (token[0] === '{') stack.push(token.index);
    if (token[0] === '}') ranges.push([stack.pop(), token.index + 1]);
  }
  return ranges.filter(([start, end]) => {
    try { return isDeepStrictEqual(JSON.parse(text.slice(start, end)), candidate); } catch { return false; }
  });
}

/** Produce a v2 adoption from two clean, pinned committed trees. */
export async function adoptFollower({ kitDir, repoDir, rev, base }) {
  kitDir = path.resolve(kitDir);
  repoDir = path.resolve(repoDir);
  if (![rev, base].every((value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value))) throw new Error('invalid revision');
  for (const [dir, revision, label] of [[kitDir, rev, 'kit'], [repoDir, base, 'follower']]) {
    if (git(dir, 'rev-parse', 'HEAD').toString().trim() !== revision) throw new Error(`${label} HEAD differs from ${revision}`);
    if (git(dir, 'status', '--porcelain').length) throw new Error(`${label} tree is dirty`);
  }
  const read = (dir, revision, name) => {
    try { return git(dir, 'show', `${revision}:${safe(name)}`); }
    catch { throw new Error(`cannot read ${name}`); }
  };
  const installed = (name) => read(repoDir, base, name);
  const release = (name) => read(kitDir, rev, name);
  const tracked = new Set(git(repoDir, 'ls-tree', '-r', '--name-only', '-z', base).toString().split('\0'));
  const legacy = JSON.parse(installed('.standards.json'));
  if (!legacy || !legacy.profiles || typeof legacy.profiles !== 'object' || Array.isArray(legacy.profiles)
    || !Object.hasOwn(legacy.profiles, 'base') || (legacy.schema !== undefined && legacy.schema !== 1)) throw new Error('expected v1 manifest including base');
  const manifest = { schema: 2, components: {} }, catalog = {}, declarations = new Map(), generatedOwners = new Map();
  const formatters = [];
  const mappedNames = Object.keys(legacy.profiles).map(componentName);
  if (new Set(mappedNames).size !== mappedNames.length) throw new Error('duplicate component name');
  for (const [id, selection] of Object.entries(legacy.profiles)) {
    if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error(`invalid profile: ${id}`);
    const version = typeof selection === 'string' ? selection : selection?.version;
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`invalid version: ${id}`);
    const name = componentName(id);
    if (Object.hasOwn(manifest.components, name)) throw new Error(`duplicate component: ${name}`);
    manifest.components[name] = { version };
    const entries = [];
    declarations.set(name, entries);
    catalog[name] = { default: version, versions: { [version]: { paths: [], requires: {}, conflicts: [], options: {} } } };
    const prefix = `profiles/${id}/${version}/`, sumPath = `.standards/${id}.SHA256SUMS`;
    const bytes = release(`${prefix}SHA256SUMS`);
    if (!installed(sumPath).equals(bytes)) throw new Error(`sums mismatch: ${sumPath}`);
    let check;
    for (const entry of sums(bytes, sumPath)) {
      const payload = release(prefix + entry.path);
      if (hash(payload) !== entry.sha256 || !installed(entry.path).equals(payload)) throw new Error(`payload mismatch: ${entry.path}`);
      entries.push([entry.path, entry.path === '.standards/check.mjs' ? release('src/portable-check.mjs') : payload]);
      if (entry.path === `.standards/${id}/check.json`) check = JSON.parse(payload);
    }
    if (id === 'base') for (const module of modules) entries.push([`.standards/v2/${module}.mjs`, release(`src/${module}.mjs`)]);
    entries.push([sumPath, bytes]);
    for (const generated of check?.generate || []) {
      safe(generated.to);
      if (generatedOwners.has(generated.to)) throw new Error(`duplicate generated owner: ${generated.to}`);
      generatedOwners.set(generated.to, name);
    }
    if (['astro-ts', 'ts-base', 'react-ts', 'vue-ts', 'next-ts'].includes(id)
      && check?.commands?.some((command) => command.run?.includes('prettier'))) formatters.push(`.standards/${id}/tool.mjs`);
  }
  if (tracked.has('.standards/generated.SHA256SUMS')) {
    const bytes = installed('.standards/generated.SHA256SUMS');
    for (const entry of sums(bytes, '.standards/generated.SHA256SUMS')) {
      if (fixedOutputs.has(entry.path)) throw new Error(`declaration collides with fixed output: ${entry.path}`);
      const payload = installed(entry.path);
      if (hash(payload) !== entry.sha256) throw new Error(`generated mismatch: ${entry.path}`);
      declarations.get(generatedOwners.get(entry.path) || 'base').push([entry.path, payload]);
    }
    declarations.get('base').push(['.standards/generated.SHA256SUMS', bytes]);
  }
  const outputs = new Map(), files = [];
  for (const [name, entries] of declarations) for (const [file, bytes] of entries) {
    if (fixedOutputs.has(file)) throw new Error(`declaration collides with fixed output: ${file}`);
    if (outputs.has(file)) throw new Error(`duplicate declaration: ${file}`);
    outputs.set(file, bytes);
    catalog[name].versions[manifest.components[name].version].paths.push(file);
    files.push({ path: file, type: 'file', sha256: hash(bytes) });
  }
  const expected = { revision: rev, sha256: hash(JSON.stringify(catalog)), checks: Object.keys(manifest.components).sort(), files };
  const { planManifest } = await import(pathToFileURL(path.join(kitDir, 'src/plan-manifest.mjs')));
  const { renderLock } = await import(pathToFileURL(path.join(kitDir, 'src/verify-lock.mjs')));
  const { withRequiredGate } = await import(pathToFileURL(path.join(kitDir, 'src/v2-required-suite.mjs')));
  const suitesBytes = installed('ci/suites.json'), suites = JSON.parse(suitesBytes);
  const unsupported = () => { throw new Error('suites require unsupported changes'); };
  if (suites.suites?.some((suite) => suite.id === 'standards-gate' && suite.os !== 'any')) unsupported();
  let required;
  try { required = withRequiredGate(suites); } catch { /* Try the existing timeout repair below. */ }
  const suitesChanged = !isDeepStrictEqual(required, suites);
  const text = suitesBytes.toString();
  if (suitesChanged && required
    && !suites.suites.some((suite) => ['standards', 'standards-gate'].includes(suite.id))
    && !suites.setup?.some((line) => line.includes('.standards/check.mjs'))
    && !suites.suites.some((suite) => suite.run.some((line) => line.includes('.standards/check.mjs')))) {
    let result;
    if (text === JSON.stringify(suites, null, 2) + '\n') {
      result = JSON.stringify(required, null, 2) + '\n';
    } else {
      const index = required.suites.findIndex((suite) => suite.id === 'standards');
      const following = required.suites[index + 1];
      if (!following) unsupported();
      const ranges = suiteRanges(text, following);
      if (ranges.length !== 1) unsupported();
      const start = ranges[0][0], lineStart = text.lastIndexOf('\n', start - 1) + 1;
      const indent = text.slice(lineStart, start);
      if (!/^[ \t]*$/.test(indent)) unsupported();
      result = text.slice(0, lineStart) + indent + JSON.stringify(required.suites[index]) + ',\n' + text.slice(lineStart);
    }
    if (!isDeepStrictEqual(JSON.parse(result), required)) unsupported();
    outputs.set('ci/suites.json', Buffer.from(result));
  } else if (suitesChanged) {
    const candidates = suites.suites?.filter((suite) => suite.id === 'standards') || [];
    if (candidates.length !== 1) unsupported();
    const candidate = candidates[0], patched = structuredClone(suites);
    patched.suites[suites.suites.indexOf(candidate)].timeout_min = 30;
    try { if (!isDeepStrictEqual(withRequiredGate(patched), patched)) unsupported(); }
    catch { unsupported(); }
    const rangesForSuite = suiteRanges(text, candidate);
    if (rangesForSuite.length !== 1) throw new Error('suite timeout token is not unique');
    const [start, end] = rangesForSuite[0], fragment = text.slice(start, end);
    const matches = [...fragment.matchAll(/"timeout_min"\s*:\s*(\d+)/g)];
    if (matches.length !== 1) throw new Error('suite timeout token is not unique');
    const replacement = fragment.replace(/("timeout_min"\s*:\s*)\d+/, (_, prefix) => prefix + '30');
    const result = text.slice(0, start) + replacement + text.slice(end);
    if (!isDeepStrictEqual(JSON.parse(result), patched)) throw new Error('suite timeout token is not unique');
    outputs.set('ci/suites.json', Buffer.from(result));
  }
  const inputs = { manifest, catalog, expected };
  outputs.set('ci/standards-inputs.json', Buffer.from(JSON.stringify(inputs, null, 2) + '\n'));
  outputs.set('.standards.json', planManifest(null, manifest, catalog).after.bytes);
  outputs.set('.standards/lock.json', renderLock(manifest, catalog, expected));
  for (const file of outputs.keys()) {
    safe(file);
    const target = path.join(repoDir, file);
    const stat = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!tracked.has(file) && stat) throw new Error(`untracked output exists: ${file}`);
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error(`unsafe output: ${file}`);
    for (let parent = path.dirname(target); parent !== path.resolve(repoDir); parent = path.dirname(parent)) {
      const parentStat = fs.lstatSync(parent, { throwIfNoEntry: false });
      if (parentStat && !parentStat.isDirectory()) throw new Error(`unsafe output parent: ${file}`);
    }
  }
  const written = [], directories = new Set();
  try {
    for (const [file, bytes] of outputs) {
      const target = path.join(repoDir, file);
      for (let dir = path.dirname(target); !fs.existsSync(dir); dir = path.dirname(dir)) directories.add(dir);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      written.push(file);
      fs.writeFileSync(target, bytes);
    }
    for (const tool of formatters) {
      execFileSync(process.execPath, [tool, 'run', 'prettier', '--write', 'ci/standards-inputs.json', ...(suitesChanged ? ['ci/suites.json'] : [])], { cwd: repoDir, stdio: 'pipe' });
      if (!isDeepStrictEqual(JSON.parse(fs.readFileSync(path.join(repoDir, 'ci/standards-inputs.json'))), inputs)) throw new Error('formatter changed parsed inputs');
      if (suitesChanged && !isDeepStrictEqual(JSON.parse(fs.readFileSync(path.join(repoDir, 'ci/suites.json'))), JSON.parse(outputs.get('ci/suites.json')))) throw new Error('formatter changed parsed suites');
    }
  } catch (error) {
    for (const file of written) {
      if (tracked.has(file)) git(repoDir, 'checkout', base, '--', file);
      else fs.rmSync(path.join(repoDir, file), { force: true });
    }
    for (const dir of [...directories].sort((a, b) => b.length - a.length)) fs.rmdirSync(dir);
    throw new Error(`adoption rolled back: ${error.message.split('\n')[0]}`);
  }
  return { files: [...outputs.keys()], components: Object.keys(manifest.components), catalog_sha256: expected.sha256, suitesChanged };
}
