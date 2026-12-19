# ci-local rules (vendored from HelloHowAreYouHaveANiceDay/standards; do not edit)

Read before changing `ci/suites.json`, local CI scripts, toolchain pins, signers or builder evidence. This profile validates the manifest in the ordinary standards gate; running suites and producing signed evidence are separate harness/operator work.

## Automated gate and evidence

- `node .standards/check.mjs` runs `node .standards/ci-local/ci.mjs check-manifest` only: it validates `ci/suites.json` and `allowed_signers.org`, not a passing build or a codehost status.
- Declare real suites, required flags, path selection and OS requirements in `ci/suites.json`. Numeric toolchain pins are minimums by default; `{version, exact: true}` requires equality or a dot-boundary extension. Non-numeric pins use the exact/prefix rule. `toolchain_os` overrides common pins for that OS. Do not invent host capability or evidence.
- Explicit `run` uses a clean detached checkout for the host's OS; `--preflight` probes toolchain capability only and writes no record when the host cannot run. Records bind the git tree, toolchain and ci-local version; `sign` signs in namespace `ci-result@hhay`, and `verify` checks signatures, tree, toolchain, selected suites and OS coverage.
- `os_required: "any"` accepts eligible host evidence, not a fabricated cross-platform pass; an explicit OS list requires all listed OSes, and required OS-bound suites still need their own evidence. Missing usable evidence is pending, not green.

## Trusted-caller boundary

`publish` pushes signed records to `refs/ci/<tree>`; `status` verifies then posts `builder-ci`. These are codehost side effects for the authorized harness, not ordinary worker checks. Workers supply results, not credentials, signatures or green statuses of their own invention.

The approval gate covers changes under `.standards/ci-local` only. `ci/suites.json`, `ci/scripts/**` and `.github/**` are not gated here; dropped suites are shown on status. `status` reads no reviews: only a trusted caller's `--approved` lifts the gated-path block. Workers must not self-approve or pass that flag to bypass review. Do not broaden this mechanical gate or mistake it for general review approval.

## Independent platform builds

An opt-in `platform_paths` object maps OS names to lists of repository globs in any mode. The default branch owns this map. Platform changes need matching native records. Changes spanning platform paths require each matching OS. Shared-only changes can pass on any configured OS. OS-specific suites apply to their own builders. Use `verify --os windows` or `verify --os macos` for diagnostics. The shared status still uses the policy.

After fetching main and the latest signed records, run `promote --dry-run` on the native host. Run `promote` to fast-forward the local `release-<os>` branch to the default tip, or supply `--sha` for an ancestor. Only verified native evidence counts. The deployment operator publishes fast-forwards separately and keeps the last installed version for rollback.
