# Native builder

Run one pull request on the current OS, independently of any Factory line, agent,
service or issue workflow. The binary contains a Go CLI and JSON-RPC driver plus
the JavaScript controller. Node 20+, Git and an authenticated GitHub CLI are
runtime prerequisites. Verification requires OpenSSH. Signing also requires a qualified
isolation executor. There is no background queue. The caller supervises the process.

## Build and inspect

With Go 1.23 or newer, run these commands from the Standards root.

```sh
node builder/package.mjs .tmp/release windows-amd64 darwin-arm64 darwin-amd64 linux-amd64
node --test builder/builder.test.mjs
```

Use an existing parent and a fresh output directory. Omitting targets builds
for the current host. Each platform directory contains one executable beside
a shared SHA256SUMS file in the output root. Checksums alone do not authenticate a
release. Install the reviewed executable on PATH or under BIM CLI's `drivers`
directory as `bim-builder.exe` on Windows or `bim-builder` elsewhere. Both
`bim-builder inspect` and `bim builder inspect` use the same implementation.
Profile releases and driver releases are independent.

The operator owns `host.json` in `BUILDER_CONFIG_DIR` (absolute), defaulting
to the user's OS configuration directory under `bim-builder`. Restrict all
access to that directory to the controller account. Missing enrollment
disables repository operations. Begin with an explicit allowlist.

```json
{"mode":"inspect","repositories":["orchard/greenhouse"]}
```

```sh
bim-builder doctor
bim-builder capabilities
bim-builder inspect orchard/greenhouse --pr 7
bim-builder status orchard/greenhouse --pr 7
bim-builder verify orchard/greenhouse --pr 7
```

The optional `ghConfigDir` selects an existing absolute GitHub CLI profile
directory. Use a dedicated identity with the least authority for this host.
The CLI accepts open, same-repository GitHub.com PRs targeting the default
branch. It resolves the PR through GitHub and checks both fetched commits.
Only byte-matched ci-local 1.8.0 and 1.9.0 releases from the base commit are
supported. A change to the manifest or ci-local directory requires separate
review and is refused by `run`. There is no approval override.

`inspect` reports potential suites and pins. `verify` reports the repository
gate under `evidence.verdict` and this OS under `native.verdict`. A repository
can pass with a pending Windows record. `status` adds the last local attempt
for these inputs. Check these verdicts and the run outcome in JSON. A zero CLI
exit means the request completed, including a completed failing suite.

## Execution and enrollment

```sh
bim-builder run orchard/greenhouse --pr 7 --head FULL_REVIEWED_COMMIT_SHA
```

Omitting `--head` on the direct CLI selects the current PR head. Use the
full SHA when requesting a reviewed operation. A changed head or base
stops subsequent publication. All evidence and commit statuses target
the resolved immutable inputs. No operation merges a PR.

- `inspect` grants no repository execution. On Windows an operator can
  enable an empty-checkout readiness probe using the pinned worker.
- `isolated` exercises a pinned executor without signing or publishing.
  It repeats completed previews on request. See [Windows worker qualification](windows/README.md).
- `local` runs setup and suites in a clean detached checkout with a reduced
  environment and temporary home. Use only for independently trusted code
  on an unprivileged development host. It shares the caller's OS identity
  and filesystem access. No signatures, pushes or status posts occur.
- `signed` requires a separate, operator-supplied isolation executor.
  Enroll the signer in each repository's protected allowed-signers file.
  Keep the private key on the trusted controller. Both passing and failing
  results can be published. The controller verifies the signature before
  publishing to `refs/ci/<tree>`, checks the remote tip, verifies the
  record and uses ci-local to post the shared GitHub status.

Example fields for signed enrollment follow. Use private absolute paths and
the reviewed executor digest. The fixture in `testdata` only simulates an
observer and cannot run real builds.

```json
{
  "mode": "signed",
  "repositories": ["orchard/greenhouse"],
  "signer": "orchid@fern",
  "key": "/private/builder/signing-key",
  "executor": "/opt/builder/isolated-executor",
  "executorSha256": "REVIEWED_SHA256"
}
```

### Isolation executor contract

A trusted host executable receives one JSON object on stdin for each
toolchain probe, setup command and suite attempt. It runs synchronously.
The executor implements the actual OS boundary. Do not enable signed mode
until this boundary has been independently qualified for the host.

```json
{"version":1,"kind":"command","work":"/temporary/worker","program":"node suite.js","argv":[],"env":{"CI_SUITE":"unit","CI_ATTEMPT":"1"},"timeout":60000}
```

- For `probe`, execute the program with the supplied argv in the same
  isolated toolchain as the suites. For `command`, execute the repository
  command in its native shell inside the isolated worker.
- Expose only the disposable worker checkout, immutable tools and the
  approved dependencies. Preserve worker changes between commands. Keep
  the controller, evidence paths, private credentials, host user profile,
  SSH agent, publishing transport and signing key inaccessible. The
  executor must reject unsafe isolation requests, enforce deadlines in
  milliseconds and drain all descendants before returning.
- Return stdout/stderr as logs, exit 0 for success, 1 for observed
  failure, and a higher exit code for infrastructure failure. Never
  supply a candidate-written result for signing. The controller keeps a
  separate checkout and delegates process launches for the two pinned
  releases through a run-only preload. Recheck the launch contract,
  probe handling and isolation tests before adding any ci-local version.
  Structured test report directories are not shared with the observer.

### Recovery

One host lock serializes builds within a configuration directory. Keep one
configuration directory per enrolled host. Completed matching attempts
are reused. The controller stores summaries in `state/`. A crash can
leave `run.lock` or an interrupted state. Before manually retiring either,
confirm there is no running worker, inspect the PR and reconcile the
evidence ref and GitHub status. Never blindly retry an uncertain publish.
Temporary checkouts are removed on normal exit. Runtime limits are one
hour for a suite run and two minutes per network or policy operation.

## Capability consumers

`describe --json` declares the BIM driver protocol. `describe --provider`
emits the AAH manifest from the same command definitions. It translates
the BIM effect `mutate` to `write` and requires the head SHA for `run`.
Use an absolute executable path and pin both hashes. Set `config_dir` on
the AAH provider named `builder`. Start with `writes: false`. Grant only
the needed read verbs through agent and role policy. On a qualified
host, enable writes and require approval for `builder.run`. Select a
timeout appropriate to the suites. An interrupted invocation needs
reconciliation just like a direct CLI invocation.

The offline tests use a disposable local Git remote, synthetic PR refs,
the fixture executor and ephemeral SSH keys. The test-only local transport
uses `mirror` with an absolute repository path, exactly one allowed
repository, `main` and `refs/pull/<number>/head`. This exercises signed
Git publication locally and never posts GitHub statuses. Keep this field
out of production enrollment.
