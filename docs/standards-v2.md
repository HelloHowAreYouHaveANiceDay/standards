# Standards v2: one repository at a time

Migration contract · tracking #105 · not a release announcement

A repository can choose the new contract without upgrading another repository. A green manifest check alone is not acceptance. The distributor goes first; no follower changes until it proves its own upgrade and rollback.

## Legacy boundary

Legacy means the unversioned manifest format, not package major 1. Preserve the CLI, lockfile, runtime inputs and released payloads at `d07536c3a859627ee516ffb1bf40470ab59c1c60` as the reproducible starting point. Pin maintenance invocations to that checkout and its local kit rather than floating main. Preserve already-vendored bytes, including older base pins that today's sync cannot regenerate. Restore those from Git, not by re-running init. Do not rewrite a release, silently upgrade a follower or publish v2 through the legacy VERSIONS lists. Reconcile pending legacy changes separately; maintenance fixes get explicit revisions.

## Selection and resolution

Keep `.standards.json`. Require `schema: 2` and a `components` object keyed by canonical name. Each value selects one exact released version and explicit options; the presence of a component enables it. Multiple languages may coexist. Below is an illustrative selection, not published versions:

```json
{
  "schema": 2,
  "components": {
    "base": {"version": "2.0.0"},
    "rust": {"version": "2.0.0", "unsafe": true},
    "ci-local": {"version": "2.0.0"},
    "repo-gate": {"version": "2.0.0"}
  }
}
```

The release catalog owns defaults, support ranges, dependencies, conflicts, generated paths and check modes. Resolve from a reviewed immutable catalog, not today's latest versions. Require base. Resolve mandatory prerequisites to the catalog's exact default if not explicitly selected; show every addition. Reject unknown selections, unsupported options, ambiguous variants, cycles, path collisions and incompatible pins before writes. No implicit removal of a stronger policy.

### Legacy mapping

- `go-base`, `go-strict` → `go` with `mode` standard or strict respectively. Both together need manual resolution.
- `ts-base`, `react-ts`, `vue-ts`, `next-ts`, `astro-ts` → `typescript` with `preset` plain, react, vue, next or astro respectively. One shared pin/runner implementation, distinct framework rules and tests. Multiple presets need explicit resolution, not last-wins.
- `dotnet-base`, `dotnet-addin` → `dotnet`; `addin` enables only the legacy framework overlay. Add-in without its base is incomplete.
- `gha-base`, `ci-base` → `github-actions`; `selfHosted` enables persistent-runner rules in addition to the pinned workflow checks. Standalone ci-base requires review of new checks. Do not install Actions in workflow-free projects.
- `rust-base`, `rust-unsafe` → `rust` with explicit `unsafe` boolean. Retain a separately enforced unsafe policy, allowlist, safety review and real Miri evidence. Unsafe without base is incomplete.
- `base`, `repo-gate`, `sdlc-docs`, `ci-local`, `release-local`, `c-base`, `pwsh-base`, `python-base`, `ruby-base`, `analytics-web`, `logging`, `firebase-web`, `stripe`, `mcp-connector`, `ui-kit`, `ui-audit`, `cost-table` → same names. Keep cost-table until non-manifest consumers are reconciled. Require CI verification for release-local. UI audit remains an explicit browser operation; separate analytics and logging while sharing privacy rules.

The generated `.standards/lock.json` records catalog revision and digest, exact closure, options, selected checks and every managed payload/generated path with digest. Exclude the lock itself from its payload inventory. Verify release identity against independently provisioned trust on adoption and upgrade, with documented rotation and withdrawal. Reject unexpected content, removals, type changes and additions inside existing release directories. Verify installed content offline before running tools via the existing `node .standards/check.mjs` entry. Keep `.standards/CONTEXT.md` and worker guidance aligned with actual selections.

## Migration transaction

1. `migrate --dry-run` is read-only. Capture baseline commit, manifest, locks, custom configuration, active suite commands/OS/path filters, signers, worker instructions and required checks. Compare intended closure and policy to actual inputs. Produce deterministic file and check deltas including adds, removals, changed severity and host requirements. Report unowned, malformed or partial installs for explicit reconciliation, never as fresh projects. Treat absent manifest plus vendored files as partial.
2. `migrate --apply` requires a reviewed plan on an unchanged clean checkout. Revalidate inputs and release identity, stage in an isolated checkout, refuse foreign files, unsafe paths, unmapped options or unmanaged changes. Preserve custom suites, wrappers, overlays, instructions, templates and signer policy. Error or interruption must leave the original checkout usable; discard failed staging rather than overwrite work. A second run yields no changes. Never push from the migration tool.
3. Compare old and new checks on the same application revision. Require one authoritative invocation of each adopted gate, retain behavioral tests and baseline protections, and distinguish required, advisory, skipped and operator-run evidence. Do not translate absent evidence into success. Resolve discrepancies before cutover.
4. One reviewed PR per consumer; verify required statuses and signed evidence for the final head. After merge verify the default branch, active worker/CI configuration and actual installed pins. Record the prior commit, evidence and revert procedure privately. Rehearse a revert that restores the prior tree and gates without downgrading unrelated repositories or relaxing host protections. Stop that rollout on regression.

## Release gates and order

1. Protect distributor source, CLI, dependencies, CI, signer and release paths. Check effective ownership, live rule configuration and bypass visibility with an authorized reader. Keep code-owner review and independently trusted verification. Candidate changes cannot supply their own trust root.
2. Qualify the resolver, offline lock verifier, versioned payloads, migration preview and apply separately. Require a current-release clean case and a meaningful failure per automated component, plus historical regression fixtures. Record actual execution and skip reasons; require the native tool where applicable. Smoke documented commands in fresh checkouts.
3. Generate mandatory shared checks for adopted Node, static-site, Python, .NET and Rust stacks after setup. Ensure a failing adopted check fails the build. Exercise single-platform, shared, renamed and unmatched native paths; require both native results for shared safety changes and every distributed target before promotion. No flaky approval for safety or provenance. Cover dependency advisories on change and schedule, secret scanning with redaction, and reviewed expiring exceptions.
4. Run builds with scoped inputs and no signing or publication authority. Verify negative credential-presence checks using synthetic markers on each host. Separate trusted verification, signing, publication and deployment. Bind verified digests to actual promoted outputs. Test post-publish failure recovery without duplicate release.
5. Self-adopt from a pinned candidate in isolation under existing trust; require legacy and v2 evidence before changing the default. Publish immutable verified artifacts only after qualification. Pilot a native Rust partial installation, a multi-language CLI and a framework web project in sequence. Verify rollback and default-branch results before expanding.
6. Refresh the private inventory against active default branches, worker configurations, nested roots and external consumers. Record explicit dispositions for archives, inaccessible repositories and non-consumers. Run independent migration PRs. Retire active legacy maintenance only after no unresolved or active dependencies remain. Preserve immutable history and recovery instructions.
