# Native release branches

## Independent promotion

The policy on the default branch controls verification. Land the ci-local upgrade
and platform path map before relying on them. A shared-only change can pass on one
enrolled host. Changes to mapped platform files require each affected OS.
A failure on another OS remains visible. Keep platform-specific work in the mapped
directories and split unrelated platform changes to preserve independent review.

For each product, use a clean checkout on the destination OS. Refresh the default
branch, release branches and signed CI records, then inspect the candidate.

```sh
git fetch origin
git fetch origin 'refs/ci/*:refs/ci/*'
node .standards/ci-local/ci.mjs promote --dry-run
```

The default candidate is the default branch tip. Pass `--sha <commit>` to select
an earlier commit on that branch. Run the native suites and publish their signed
records through the enrolled builder if evidence is missing. Run the product's
predeployment checks for that same commit before proceeding.

Repeat the command without `--dry-run` and with the same explicit SHA. It verifies
native evidence and advances only the local `release-windows` or `release-macos`
branch. An authorized publisher can then use `git push origin release-windows`
on Windows or `git push origin release-macos` on macOS. Never force a promotion.
A failed check leaves that host on its previous build. Keep the previous installation
for local rollback. Promotion does not sign binaries or install anything.
