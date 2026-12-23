import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { planBlobs } from './plan-blobs.mjs';
import { matchesStagedScope, captureLegacyLocks, summarizeLegacy } from './legacy-baseline.mjs';
import { revalidatePlan } from './revalidate-plan.mjs';
import { stagingInventory } from './staging-inventory.mjs';

const oidPattern = /^[0-9a-f]{40}(?![\s\S])/;
const outputLimit = 16 * 1024 * 1024;

/** Materialize reviewed bytes in the caller's disposable object store only. */
export function indexCandidate(root, commit, before, next, plan) {
  return materialize(root, commit, before, next, plan, false);
}

/** Internal reviewed staging entry; permission is derived only from pinned Git evidence. */
export function indexReviewedCandidate(root, commit, reviewed, ...args) {
  try {
    const { before, current } = revalidatePlan(root, commit, reviewed, ...args);
    const next = stagingInventory(root, commit, before, ...args);
    const removals = current.plan.filter((row) => row.after === null);
    if (removals.length) {
      const inventory = captureLegacyLocks(root, commit);
      const summary = summarizeLegacy(root, commit);
      if (!inventory.locks.length || inventory.locks.some((lock) =>
        lock.kind !== 'profile' || lock.entries === null) ||
          summary.reasons.some((reason) => reason.startsWith('lock-') ||
            reason.startsWith('payload-') ||
            ['manifest-missing', 'vendor-missing', 'mapping-review'].includes(reason)) ||
          removals.length !== inventory.locks.length) throw new Error();
      for (const lock of inventory.locks) {
        const row = removals.find((row) => row.path === '.standards/' + lock.name);
        if (!row || row.before?.mode !== '100644' || row.before.oid !== lock.oid) throw new Error();
      }
      if (before.managed.some((row) => row.path === '.standards/lock.json')) throw new Error();
      const replacement = next.filter((row) => row.path === '.standards/lock.json');
      if (replacement.length !== 1 || replacement[0].mode !== '100644') throw new Error();
    }
    return materialize(root, commit, before, next, current.plan, true);
  } catch {
    throw new Error('Unable to index migration candidate');
  }
}

function materialize(root, commit, before, next, plan, reviewed) {
  try {
    const old = [...before.managed,
      ...(before.manifest === null ? [] : [before.manifest]), before.suite];
    const expected = planBlobs(old, next);
    if (!isDeepStrictEqual(plan, expected) || (!reviewed && expected.some((row) => row.after === null)) ||
        [...old, ...next].some(({ path }) => !(path.startsWith('.standards/') ||
          path === '.standards.json' || path === 'ci/suites.json')) ||
        typeof commit !== 'string' || !oidPattern.test(commit)) throw new Error();

    const env = Object.fromEntries(Object.entries(process.env)
      .filter(([key]) => !key.startsWith('GIT_')));
    Object.assign(env, {
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1',
      GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
      GIT_AUTHOR_NAME: 'Migration Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'Migration Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
      GIT_AUTHOR_DATE: '2000-01-01T00:00:00 +0000',
      GIT_COMMITTER_DATE: '2000-01-01T00:00:00 +0000',
    });
    const git = (args, input) => {
      const result = spawnSync('git', ['-c', 'core.hooksPath=/dev/null',
        '-c', 'commit.gpgSign=false', ...args], {
        cwd: root, env, input, stdio: 'pipe', timeout: 30000,
        killSignal: 'SIGKILL', maxBuffer: outputLimit,
      });
      if (result.error || result.signal || result.status !== 0 ||
          result.stdout.length > outputLimit || result.stderr.length > outputLimit) throw new Error();
      return result.stdout;
    };
    const oid = (args, input) => {
      const output = git(args, input).toString('utf8');
      if (!/^[0-9a-f]{40}\n$/.test(output)) throw new Error();
      return output.slice(0, -1);
    };
    const temp = realpathSync.native(tmpdir());
    const fromRoot = relative(root, temp);
    if (fromRoot === '' || (!isAbsolute(fromRoot) &&
        fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`))) throw new Error();
    if (!git(['cat-file', '-t', commit]).equals(Buffer.from('commit\n'))) throw new Error();

    const directory = mkdtempSync(join(temp, 'index-candidate-'));
    try {
      env.GIT_INDEX_FILE = join(directory, 'index');
      git(['read-tree', commit]);
      const files = new Map(next.map((entry) => [entry.path, entry]));
      for (const row of plan) {
        if (row.after === null) {
          git(['update-index', '--force-remove', '--', row.path]);
          continue;
        }
        const blob = oid(['hash-object', '-w', '--no-filters', '--stdin'], files.get(row.path).bytes);
        if (blob !== row.after.oid) throw new Error();
        git(['update-index', '--add', '--cacheinfo', row.after.mode, blob, row.path]);
      }
      const result = plan.length === 0 ? commit : oid(
        ['commit-tree', oid(['write-tree']), '-p', commit, '--no-gpg-sign'],
        Buffer.from('Migration candidate\n'));
      if (matchesStagedScope(root, commit, result, plan) !== true) throw new Error();
      return result;
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  } catch {
    throw new Error('Unable to index migration candidate');
  }
}
