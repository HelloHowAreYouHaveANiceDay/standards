# Windows worker qualification

The native x64 worker is for inspection and **unsigned isolated previews**.
It is not qualified for signing. Use the controller from the parent directory.
Routine runs use the controller account. Only the optional device repair below needs an administrator.

## Build and test

Run in Windows PowerShell at the Standards root. Choose a fresh output directory.

```powershell
.\builder\windows\build.ps1 -OutputDirectory .tmp\worker
node --test tests/native-builder.test.mjs
```

The build uses the x64 .NET Framework compiler and emits an executable and
its SHA-256 digest. Pin a reviewed build in an owner-only directory. Example
fields for the controller's private host.json follow.

```json
{
  "mode": "inspect",
  "repositories": ["orchard/greenhouse"],
  "windowsProbe": true,
  "executor": "C:\\Orchard\\builder-worker.exe",
  "executorSha256": "REVIEWED_SHA256"
}
```

Run `bim builder doctor`. Top-level `ok` concerns the configured CLI and
repository inspection. The optional `worker` field independently reports
whether a new AppContainer can read and write the Windows NUL device.
The probe uses an empty checkout and no candidate command. A successful probe
alone is insufficient to qualify the host.

- `unavailable` means the shell probe failed. Cargo needs NUL when it
  creates child processes. Check the worker under the actual host identity.
  Use a compatible host or review the optional device repair below.
- `probe_failed` means the observer could not complete the check. Validate
  the executable pin, Windows profile creation and job support.
- `available` permits the next qualification step. Publication stays disabled.

## Optional NUL repair

Check the device from **ordinary** x64 Windows PowerShell in the Standards
root. The synthetic tests operate on an in-memory ACL.

```powershell
.\builder\windows\nul-access.ps1 Check
```

If the grant is missing, review both the script and NullDevice.cs from a
trusted checkout. Run the following once in **elevated** Windows PowerShell.

```powershell
.\builder\windows\nul-access.ps1 Install
```

This adds read/write access (0x12019f) on the NUL device for **all ordinary
AppContainers** (S-1-15-2-1), including apps unrelated to Builder. It leaves
file permissions and the restricted-package group unchanged. A SYSTEM task
named Standards-Builder-Null reapplies the grant on boot using a fixed
helper under Program Files. Only SYSTEM and Administrators may access the
installed helper. No task is needed if the grant was already present.

Check `bim builder doctor` from the normal controller account after installation
and again on the next boot. Never launch the builder itself elevated.
NUL availability alone does not prove Rust tooling works. Test a scratch
Cargo project, rustfmt and Clippy. Check that Rust's `canonicalize` can
resolve the checkout within the sandbox before trusting any failure.

For rollback use elevated Windows PowerShell.

```powershell
.\builder\windows\nul-access.ps1 Remove
```

Removal disables the task, then removes only the grant recorded for this
kernel session and deletes the task and helper. A volatile machine registry
key tracks the before/after ACLs. If permissions drift, removal stops with
the task disabled for manual review.

## Unsigned qualification

In a separate test enrollment, set `mode` to `isolated`, remove `windowsProbe`,
keep the executor pin and set `windowsToolkit` to an absolute directory of
operator-staged, credential-free tools. The controller copies that directory
into a disposable tree for each attempt. Only stage ordinary directories
and files. The worker uses `bin`, `rust/bin`, `gcc/bin` and Windows System32.
Use actual tool binaries, with no host profile or toolchain-manager dependency.
For Cargo, stage locked vendored dependencies under `vendor` and the source
replacement rules in `cargo-config.toml` with `@VENDOR@` as the directory.
The worker fills in the disposable path and sets offline mode. It also sets
Node's preserve-symlinks options to avoid resolving private ancestors.

Run `bim-builder run orchard/greenhouse --pr 7 --head FULL_REVIEWED_COMMIT_SHA`.
The NUL preflight runs before the first repository command. A host failure
returns a CLI error, never a failed PR record. The Windows toolkit option
is rejected in signed mode.

## Boundary and recovery

A new AppContainer profile with no requested capabilities belongs to each
attempt. The worker grants its SID modify access on the checkout and scratch
directory and read/execute access on the copied tools. It constructs a fresh
environment. The package can also see OS resources accessible to ordinary
AppContainers. Review host ACLs, shared resources and network policy before
trusting a deployment. See [Microsoft's AppContainer guidance](https://learn.microsoft.com/en-us/windows/win32/secauthz/implementing-an-appcontainer).

Each command enters a kill-on-close Job Object at creation. The observer
passes only standard handles, enforces a deadline, terminates remaining
descendants and checks the active count. Normal cleanup removes the
AppContainer profile before deleting the temporary tree. After an interrupted
run, inspect the controller lock, temporary tree and matching container.id
before retrying. Never remove unrelated profiles.

Before any signing rollout, independently qualify credential and network
isolation, cancellation, crash recovery and tool compatibility with known
passing and failing suites. The synthetic smoke covers file access, filtered
environment, protected tools and timeout cleanup. It does not establish
those broader guarantees.
