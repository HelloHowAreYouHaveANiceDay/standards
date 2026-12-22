#!/usr/bin/env node
// Released trees profiles/<name>/<x.y.z>/ must remain identical to the merge base.
//   node scripts/append-only.mjs [base-ref]     # default origin/main
import { spawnSync } from 'node:child_process';

const base = process.argv[2] || 'origin/main';
function git(...args) {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  if (r.status !== 0) {
    console.error(`append-only: git ${args.join(' ')} failed:\n${r.stderr || r.error || 'unknown error'}`);
    process.exit(2);
  }
  return r.stdout;
}

// Resolve once so membership and content use the same Git-selected merge base.
const mergeBase = git('merge-base', base, 'HEAD').trim();
function releases(ref) {
  const trees = new Map();
  for (const entry of git('ls-tree', '-r', '-t', '-z', ref, '--', 'profiles/').split('\0')) {
    const tab = entry.indexOf('\t');
    if (tab < 0) continue;
    const name = entry.slice(tab + 1);
    const [mode, type, oid] = entry.slice(0, tab).split(' ');
    if (type === 'tree' && /^profiles\/[^/]+\/\d+\.\d+\.\d+$/.test(name)) trees.set(name, `${mode} ${oid}`);
  }
  return trees;
}
const before = releases(mergeBase);
const after = releases('HEAD');
const bad = [...before.keys()].filter((name) => before.get(name) !== after.get(name));
if (bad.length) {
  console.error(`append-only: released version dirs are immutable; these changes vs ${base} must be reverted (release a new version instead):`);
  for (const name of bad) console.error(`  ${name}`);
  // Keep file-level diagnostics, with NUL delimiters so tabs/newlines in names
  // cannot alter which entries are considered part of a release.
  const changes = git('diff', '--no-renames', '--name-status', '-z', mergeBase, 'HEAD', '--', 'profiles/').split('\0');
  for (let i = 0; i + 1 < changes.length; i += 2) {
    const [status, name] = changes.slice(i, i + 2);
    if (bad.some((release) => name.startsWith(`${release}/`))) console.error(`  ${status}\t${name}`);
  }
  process.exit(1);
}
console.log(`append-only: OK (no changes to released version dirs vs ${base})`);
