# release-local rules (vendored from HelloHowAreYouHaveANiceDay/standards; do not edit)

Read before editing `ci/release.json`, `ci/deploy.json`, release assets/hooks or deployment steps. The ordinary gate validates configuration only; actual release/deploy, secrets and codehost writes belong to an explicitly authorized harness/operator, not an unapproved worker handoff.

## Automated gate versus execution

`node .standards/check.mjs` runs `node .standards/release-local/release.mjs check`, linting the release/deploy configs that exist. A green config check is neither signed CI evidence nor a release or deployment.

Explicit `release <tag>` requires a clean checkout with HEAD at the tag's commit, and the configured version must equal the tag minus `tag_prefix` (default `v`). Explicit `deploy <sha>` requires a clean checkout at that commit. Both require green `ci verify --sha <commit>` from the sibling vendored ci-local profile for that tree; missing/pending evidence is not approval. Do not bypass checks or guess a version/commit.

## Operator boundaries and failure reporting

- The release runner builds, expands configured assets, hashes them into `SHA256SUMS`, and invokes `gh release create` using harness-provided `GH_TOKEN`. Workers do not obtain/print secrets or perform codehost publishing simply because the config check passed.
- Deployment loads the repository's secret env file through the harness and redacts values in step output. Missing secrets fail unless `ci/deploy.json` explicitly sets `secrets: false`; do not add that exception to evade credential provisioning. Document names, never values.
- Release `--dry-run` still executes build steps and writes hashed output; it skips publishing and post hooks. It is not a side-effect-free config check. Inspect configured build/deploy steps before any authorized execution.
- Post hooks run AFTER publication. A `post-failed` result means the release IS published, not rolled back: report the published state and failed hook to the operator rather than blindly retrying publication or claiming nothing changed.

## watch

`release.mjs watch --config <deploy-watch.json>` is an operator/scheduler verb, not a worker handoff. It deploys only through `release.mjs deploy <sha>` (never directly), only when `ci verify` is green and the live commit is an ancestor of main's head, and it is quiet when healthy: stdout lines report only deploys, failures and errors. `check --config <deploy-watch.json>` lints the watcher config.
