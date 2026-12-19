# ci-local

Builder-side CI (spec `_design-ci/spec-builder-side-ci.v3.md`, slice S0a): the vendored, zero-dependency
`.standards/ci-local/ci.mjs`, driven by the repo-owned manifest `ci/suites.json`. The harness runs `run`, `sign` and
`publish`; `verify` / `status` are the mechanical gate. The gate in the follower's own CI only lints the manifest
and allowed signers (`check-manifest`); no tests run on GitHub.

## 1.9.0

Opt-in platform_paths assigns native PR checks to changed platform files. Shared changes accept a passing configured host. Local promote verifies the native build before advancing its release branch.

## 1.8.0

No single OS blocks an any-mode tree (owner decision, libo 2026-11-29: "No single os should be blocking."). Replaces the
1.3.0 rule for `os_required: "any"` only; all-of lists are unchanged. `VERSION` is 1.8.0, so a tree that re-syncs re-runs
once (`ci-version-mismatch`). Minor (a relaxation): no follower code can newly fail; manifest, record schema
(`ci-record/1`) and `allowed_signers.org` unchanged.

- Carry forward the worker `RULES.md` shipped in 1.7.1, byte-identical to current source. The original unmerged
  1.8.0 candidate predated that policy and would delete it during a follower upgrade. Rebuilt the draft with
  `scripts/release.mjs` in a fresh staging kit, adding the policy and regenerating SHA256SUMS; existing payload
  bytes and every version already on main are unchanged. A real 1.7.1 -> 1.8.0 sync/bump regression verifies that
  the policy and its lock entry survive. This corrects an unpublished candidate, not a published release.
- Any-mode, at least one usable record passes: the verdict is pass. Every failing usable record (another OS's, or a
  replaced red of the same OS, see below) is reported under `notes` as `record-failed-nonblocking` with `os`, `signer`,
  `reason`, `failed_suites` (suite ids with status `failed`), `failed_tests` (when the record carries 1.7.0 ids) and
  `replaced: true` for a record a later publish replaced. `status` posts success with the description
  `pass (<os> failed: <suites, or the reason when no suite failed>; ...)`, e.g. `pass (windows failed: functions-local-test)`;
  human `verify` prints `[non-blocking: ...]`.
- The per-suite required checks then read the passing records only; their abuse checks (`skipped-os-abuse`,
  `skipped-path-abuse`, `skipped-absent-abuse`, `suite-missing`) still apply to those records. One exception keeps an
  OS-bound suite honest: a required suite that every passing record reports `skipped:os` and that `failed` on a failing
  record of its own OS is `suite-failed` (`... (no passing record runs it)`), not pending "needs a <os> host".
- Every usable record fails: fail as before (`record-failed` per record, `suite-failed` per suite).
- No record yet / no usable record / a required OS-bound suite with no host: pending as before.
- Same OS (decision): the 1.3.0 "never out-voted" rule now holds only while no record passes. In any-mode a replaced red
  (a host re-running the same tree) is non-blocking once any record passes, the same host's later pass included; it is
  still reported, with `replaced: true`. A flaky red re-run to green therefore passes, with the red kept visible in the
  status description. In all-of mode a replaced red still fails the tree (1.3.0 unchanged).
- Kit tests: on macOS run `npm test` with `TMPDIR` on a real path (e.g. under `/private/tmp`). With the default
  `/var/folders/...` (a symlink) the released 1.0.1 compat test and ~24 check/release/deploy tests fail on main too.

## 1.7.1

- Ship concise local worker policy, including the existing manual decisions and the limits of automated checks. No checker behavior change.

## 1.7.0

Failing and flaky test ids in records (pmt test rework, owner decision 4, 2026-11-29), so a red on one host can be triaged
from another. `VERSION` is 1.7.0, so a tree that re-syncs re-runs once (`ci-version-mismatch`). Minor: no follower code
can newly fail; the record schema stays `ci-record/1` and every new field is optional (a 1.6.0 verifier accepts a record
that carries them; test `1.7.0 compat`).

- `run` gives every suite attempt a fresh report dir in `CI_LOCAL_REPORTS` (`<out>/reports/<suite>/<attempt>`), plus
  `CI_LOCAL_SUITE` and `CI_LOCAL_ATTEMPT`. Runners may write JUnit XML (`*.xml`), a Vitest JSON report or a Playwright
  JSON report (`*.json`) there; use a unique file name per command.
- A `failed` suite records `failed_tests` (last attempt), `flaky_tests` (failed on attempt 1, passed on attempt 2, plus
  Playwright in-run flakies) and `log_tail`. A `flaky` suite records `flaky_tests` and the FIRST attempt's `log_tail`. A
  `passed` suite records only `flaky_tests`, when its runner retried a test itself. Nothing is added to a clean pass.
- Entries are `{id: "<file>::<title path joined by ' > '>", project?, error}`: the file repo-relative with `/` (an
  absolute path under the checkout is made relative; Playwright JSON is joined with `config.rootDir`), `error` the first
  line, ANSI stripped, max 200 chars. At most 50 per list; the rest is counted in `failed_tests_omitted` /
  `flaky_tests_omitted`.
- `log_tail`: the last 80 lines (max 500 chars each). Redacted with the secret-scan template's rules (a test keeps the two
  in step) plus `Bearer`/`Basic`/`token <value>` and `password|secret|token|api_key|...=<value>`.
- No report, or an unreadable one: `log_tail` only. Collecting never changes a suite's status or the outcome.
- `verify --json` lists the ids per record: `records[].failed_tests` / `flaky_tests` (`{<suite>: ["<id> [<project>]"]}`).
- Known: the 1.0.1 compat test fails on macOS (released 1.0.1 code; unchanged, as on main).

## 1.6.0

`status` reads no reviews (spec `_design-ci/spec-ci-simple.v2.md`, owner go 2026-11-20). `VERSION` is 1.6.0, so a tree
that re-syncs re-runs once (`ci-version-mismatch`).

- `status` makes no GitHub GET: the CODEOWNERS parser, the `commits/<sha>/pulls` and `pulls/<n>/reviews` reads and the
  `manifest_approval` result field are gone. It verifies, then POSTs the `builder-ci` status.
- A change under `.standards/ci-local` is `manifest-changed` unless the trusted caller passes `--approved` (kept, same
  meaning as 1.5.0). The one human gate is GitHub's own code-owner review on the PR, not this tool.
- Everything else is as 1.5.0 (gated path, suites-dropped suffix, records, `run`/`sign`/`publish`/`verify`).
- Kit: `.github/workflows/release-tags.yml` and `.github/scripts/release-tags.sh` are deleted; tags are no longer
  created by a workflow.
- **repo-gate 2.0.0: do not use.**

## 1.5.0

The trust gate narrows to the vendored tree (spec `_design-ci/spec-ci-trust-gate.v3.md`, owner go 2026-11-20).
`VERSION` is 1.5.0, so a tree that re-syncs re-runs once (`ci-version-mismatch`).

- `verify` and `status` gate only `.standards/ci-local`. A change there is `manifest-changed` unless a code owner
  approved the commit (`status`, as in 1.4.0) or the trusted caller passes `--approved`. Edits to `ci/suites.json`,
  `ci/scripts/**` and `.github/**` are no longer gated here (green builder-ci is the rule for them).
- `--approved` is a supported flag, no longer deprecated: it means the trusted caller (the factory) already verified
  the change. The `ci-manifest-approved` label wording is gone from the code and the messages.
- A default-branch suite id missing from the head `ci/suites.json` ("suites dropped") adds `; suites dropped: <ids>` to
  the `builder-ci` status description and `suites_dropped` to the `verify` result, so a reviewer sees it.
- Kit test: a branch may not modify or delete files in any released `profiles/<name>/<x.y.z>/` dir.

## 1.4.0

The code owner's review replaces the `ci-manifest-approved` label (libo go, 2026-11-19: approving the PR and also
labelling it is redundant). `VERSION` is 1.4.0, so a tree that re-syncs re-runs once (`ci-version-mismatch`).

- `status`: when the head changes `ci/`, `.standards/ci-local/` or `.github/` and `--approved` is not given, it asks
  GitHub (`GET commits/<sha>/pulls`, `GET pulls/<n>/reviews`) whether an open PR whose head is this commit has an
  APPROVED review **on this commit** from a code owner of every changed path. That counts as the approval.
  - Owners come from CODEOWNERS on the **default branch** (`.github/`, root or `docs/`), so a PR can't name its own
    approver. Only user owners (`@login`) count; teams and emails don't.
  - The latest non-comment review per person counts, so a later "changes requested" withdraws an approval.
  - An approval of an older commit doesn't count. With stale-review dismissal (repo-gate item 3), a push needs a
    fresh approval anyway.
  - The result carries `manifest_approval` (`{approved, pr, by}` or `{approved: false, why}`).
- `--approved` (the label's flag) still works and is deprecated; 2.0.0 removes it. `verify` is unchanged: it is
  offline and still needs `--approved` for a CI-file change.
- The script-entry check compares real paths, so `ci.mjs` runs when invoked through a symlinked dir (macOS `/var` is
  `/private/var`). Before, it exited 0 with no output there.
- Pairs with repo-gate 2.0.0, which puts `/ci/` and `/.standards/` under the owner's review.

## 1.3.1

- Enrolls the macOS builder host signer in `allowed_signers.org`: `hermes@mac1` (haus, the Mac agent; ed25519, namespace
  `ci-result@hhay`, valid-before 20270215, fingerprint `SHA256:HPOzKO2p2GifvPQqQ5DKb8pHhRNeaF/pelIuF8s8FcY`). Spec v4
  section 5 slice A5; owner go 2026-11-17 (bim-cli macOS release).
- `run --checkout`: scratch-dir cleanup retries (10 x 500 ms) and only warns on failure. Before, a transient Windows
  EPERM on `rmSync` replaced the run's result with an internal error, so nothing was published.
- `VERSION` is 1.3.1, so a re-synced tree re-runs once.

## 1.3.0

A failing record is never out-voted (spec `_design-ci/spec-builder-side-ci.v5.md` section 5, "a usable record with outcome
fail ... means failure"; "one OS record failed, another passed: failure"). Gap found on factory tree 5a58e295: a host that
re-runs a tree publishes the same file name (`record.<os>.<host>.json`), so a later pass replaced its own earlier red and
`verify` posted success. `VERSION` is 1.3.0, so a tree that re-syncs re-runs once (`ci-version-mismatch`).

- `verify` also reads the older commits of `refs/ci/<tree>` and counts any FAILING record that a later publish replaced
  (same signature, tree, OS, version, toolchain and key checks as a current record). A replaced PASS is ignored; it
  changes nothing. The failure reason says `(replaced by a later record; ...)`.
- A flaky test is fixed, never out-voted: the tree stays red until a new tree (the fix) is built. Re-running a red tree
  to get green no longer works.
- Manifest schema, record schema and `allowed_signers.org` unchanged.

## 1.2.0

Stack templates and `ci init` (spec `_design-ci/spec-builder-side-ci.v5.md` 4.1, slice R1; owner go 2026-11-16). Additive:
the manifest schema is unchanged. `VERSION` is 1.2.0, so a tree that re-syncs re-runs once (`ci-version-mismatch`).

- `.standards/ci-local/templates/<stack>.json` for node, rust, python-uv, dotnet, static-site. All `os_required: "any"`,
  every suite `os: "any"`, plus a `secret-scan` suite (`node ci/scripts/secret-scan.mjs`). rust pins cargo/rustc 1.80 and
  `toolchain_os.windows.gcc`; lint / link-check suites use `npm run <x> --if-present` so a repo without the script passes.
- `templates/secret-scan.mjs`: zero-dep scan of git-tracked files for credential shapes; prints `file:line: rule`, never
  the match; `secret-scan:allow` on a line exempts it.
- New verb `ci init --stack <s> [--force]`: copies the template to `ci/suites.json` and the scanner to
  `ci/scripts/secret-scan.mjs`. Refuses an existing `ci/suites.json` (`exists`) without `--force`. Edit the pins and
  suites afterwards; `ci/` is on the fail-closed path list, so the first PR needs the manifest label.
- `allowed_signers.org` unchanged (byte-identical to 1.1.1).

## 1.1.1

Pins are minimums; a tree with no manifest is pending (spec `_design-ci/spec-builder-side-ci.v5.md`, slice A4; owner
2026-11-14). Same manifest schema, additive. `VERSION` is 1.1.1, so a tree that re-syncs re-runs once
(`ci-version-mismatch`).

- Toolchain pins are MINIMUMS: the host version must be >= the pin, compared as dotted numbers (missing parts 0), in
  `run`, `--preflight` and `verify`. rustc 1.100 against pin 1.99 is capable (it was `host-not-capable`). The record
  keeps the ACTUAL probed version. A pin that is not dotted numbers ("stable") still matches exactly.
- A pin may be `{"version": "1.99", "exact": true}` (probe optional for built-in tools) to keep the old rule: equal
  to the pin or extending it at a dot boundary. Use it only when the suite really needs that version. The lint
  accepts `exact` (boolean only).
- No manifest: `run` fails with `error.code` `no-manifest` (was `manifest-missing`); `verify` of a commit without
  `ci/suites.json` is PENDING (exit 2, "no-manifest: ci/suites.json not at <sha>", status `pending`), not a red
  `manifest-missing`. A tree with no vendored ci.mjs at all cannot run this code; the harness must map that case.
- standards' own manifest: node 22 / go 1.23 as minimums (hosted CI used those; the host has 26 / 1.26).

## 1.1.0

Any-host records (spec `_design-ci/spec-builder-side-ci.v4.md` section 5, slice A1; owner 2026-11-14: one passing
record from the building host's OS is enough, no dual-OS requirement). Additive: a tree that vendors 1.0.x keeps
verifying with its own copy; a tree that re-syncs to 1.1.0 re-runs once (`ci-version-mismatch`: records carry
`ci_local_version`, and `VERSION` now equals the profile version; 1.0.0/1.0.1 shipped `VERSION = '1.0.0'`).

- Manifest: `os_required` also takes the string `"any"` (one passing record from any OS suffices; the list form
  keeps its all-of meaning). It stays mandatory. `toolchain_os` (`{"windows": {...}}`) is merged over `toolchain`
  for that OS before probing and before verifying. The lint refuses, in all-of mode, a suite `os` that is not in
  `os_required`.
- `run`: a host whose probes are missing or mismatched writes NO record and fails with error code
  `host-not-capable` (exit 3, every gap listed); it used to write a red `toolchain-drift` record.
  `run --preflight` runs only that probe step. Harnesses key on `error.code`, not the exit code.
- Records are `record.<os>.<host-id>.json` (host-id = signer principal after `@`); a host re-running replaces only
  its own file. The legacy `record.<os>.json` is still read.
- `verify`: a record that fails any check (unsigned, bad or expired signature, wrong tree/OS/version, toolchain,
  key) is ignored and listed under `notes`; it never grants a pass. Any-mode counts every verified record, all-of
  mode the OSes in `os_required`; a usable record with outcome fail, or a failed required suite, is `fail`.
  Pending (exit 2, never mergeable): no `refs/ci/<tree>` ("no record yet"), no usable record, a missing all-of OS, or
  a required suite every usable record reports `skipped:os` ("needs a <os> host"). `skipped:os` on a record whose
  OS the suite includes is `skipped-os-abuse` (fail). `ci/` joins the fail-closed path list with
  `ci/suites.json`, `.standards/ci-local` and `.github`.
- `publish` retries the ref push 5 times with jitter (was 2), since several hosts now push one ref.
- Not in this version (spec 5.10 / owner 2026-11-14): `same_across_os` hashes, WSL enrolment, force-fetch before
  verify (slice A3, harness side).

## 1.0.1

- Enrolls the first harness signer in `allowed_signers.org`: `hermes@win1` (ed25519, namespace `ci-result@hhay`,
  `valid-before=20270212`, 90 days). No code change; `ci.mjs` is byte-identical to 1.0.0. Pilot slice S2.

## 1.0.0

- First release. Verbs: `run` (clean detached checkout, `--checkout` makes one; suites for this host's OS;
  record `record.<os>.json` keyed by tree + toolchain + ci-local version; reuse of a passing record in `--out`),
  `sign` (`ssh-keygen -Y sign`, namespace `ci-result@hhay`), `publish` (`refs/ci/<tree>`, keeps the other OS
  records; each publish is a new commit whose parent is the previous ref commit, so pushes are fast-forwards),
  `verify` (signature vs the default branch's `.standards/ci-local/allowed_signers.org`, tree binding, toolchain,
  required suites, `os_required`; exit 0 pass, 1 fail with named reasons, 2 pending), `status` (POST commit status
  `builder-ci`; `--dry-run` prints the request; token from `GH_TOKEN`/`GITHUB_TOKEN`), `check-manifest`.
- Envelope `{ok,result}` / `{ok:false,error:{code,message}}` with `--json`. Exit: 0, 1, 2 (verify pending),
  3 error, 64 usage.
- Manifest extension over the spec: suite field `if_exists` (list of repo paths). If any is absent the suite is
  recorded `skipped:absent`; verify rejects that status when the files exist at the head.
- Not in 1.0.0: `ci init` (workflow -> manifest drafting); reuse from `refs/ci/<tree>` (only the local `--out`
  record is reused); label lookup for `--pr` (pass `--approved`, the human `ci-manifest-approved` label).
- Windows and Linux tested. macOS paths are written and UNTESTED.
- `allowed_signers.org` ships with no keys; harness hosts enroll theirs in a later slice.
- Path deviation from the spec: files live under `.standards/ci-local/` (`ci.mjs`, `allowed_signers.org`), not
  `.standards/ci/`, because sync.mjs only lets a profile write `.standards/<its own name>/`. The fail-closed
  manifest diff covers `ci/suites.json`, `.standards/ci-local` and `.github`.
