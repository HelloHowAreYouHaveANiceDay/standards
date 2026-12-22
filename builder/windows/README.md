# Windows worker qualification

The native x64 worker is for inspection and **unsigned isolated previews**.
It is not qualified for signing. Use the controller from the parent directory.
There is no service, Factory line, shared agent account or administrator setup.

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
  Use a compatible worker host if the device is unavailable. Do not run
  candidate commands as the controller or grant broad device access.
- `probe_failed` means the observer could not complete the check. Validate
  the executable pin, Windows profile creation and job support.
- `available` permits the next qualification step. Publication stays disabled.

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
