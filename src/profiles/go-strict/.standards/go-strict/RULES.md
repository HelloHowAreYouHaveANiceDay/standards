# go-strict rules (vendored from HelloHowAreYouHaveANiceDay/standards; do not edit)

Read before editing Go code, suppressions or lint configuration in a repo adopting `go-strict`. This selects broader Go checks instead of `go-base`; retain the adopted selection rather than silently dropping to the correctness-only profile.

## Automated gate and scope

`node .standards/check.mjs` runs `go vet ./...`, `gofmt -l` (output fails) and pinned golangci-lint with `--new-from-merge-base=origin/main ./...`. The `origin/main` ref and enough history for a merge base are prerequisites. The new-issues ratchet is not proof that all code is clean; do not invent a base or bypass missing history.

Strict enables `errcheck`, `staticcheck`, `govet`, `ineffassign`, `unused`, `gosec`, `gocritic`, `exhaustive`, `misspell`, `bodyclose` and `nolintlint`. A default switch arm counts as exhaustive (`default-signifies-exhaustive: true`).

## Existing exceptions and review

- The vendored config excludes gosec G107, G204, G304, G301, G306, G115 and G703 for the trusted-config/path, intentional permission and domain-bound assumptions documented beside them. These exclusions do not authorize unsafe input handling: review whether those assumptions actually hold.
- `_test.go` paths exclude `errcheck`, `gosec` and `bodyclose`; `main.go` paths exclude `gosec`; staticcheck text `QF1005` is excluded as a readability preference. These are the current config's scopes, not blanket production safety waivers.
- Never hand-edit generated `.golangci.yml` or vendored files. Overrides belong in `.golangci.local.yml`, each with a reason; re-run kit sync (lists append, scalars replace). Every inline `//nolint` names its linter and reason. Do not broaden exclusions merely to turn the ratchet green.
