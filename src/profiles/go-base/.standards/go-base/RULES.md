# go-base rules (vendored from HelloHowAreYouHaveANiceDay/standards; do not edit)

Read before editing Go code, lint suppressions or Go lint configuration in a repo adopting `go-base`. This is the correctness-focused Go selection; `go-strict` is the alternative broader selection, not a second overlay to stack on it.

## Automated gate and scope

`node .standards/check.mjs` runs `go vet ./...`, checks owned Go files with `gofmt -l` (any output fails), and runs pinned golangci-lint with `--new-from-merge-base=origin/main ./...`. Keep the `origin/main` ref and enough git history for a merge base available; do not substitute a guessed base or disable the ratchet to make a check pass.

The golangci selection enables `errcheck`, `govet`, `staticcheck`, `unused`, `ineffassign` and `nolintlint`, with other linters off by default. The new-issues ratchet is not proof that all existing code is lint-clean; `go vet` and formatting remain separate checks.

## Overrides

Never hand-edit generated `.golangci.yml` or vendored `.standards/` files. Put necessary native overrides in `.golangci.local.yml`, each with a reason, then re-run kit sync to regenerate (lists append; scalars replace). Inline `//nolint` must name the specific linter and explain why; bare or reasonless suppressions fail `nolintlint`. Do not use configuration changes as an unexplained green-check shortcut.
