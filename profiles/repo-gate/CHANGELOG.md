# repo-gate

The factory baseline rule (spec section 9) as data: the sensitive-paths CODEOWNERS block, the `sensitive-paths-gate`
ruleset, and `gate.mjs`, which verifies a repo against both (`--offline`: the CODEOWNERS block in follower CI; `--repo`:
the live rules via `gh api`, what the factory's `system check` and Hermes run). Not a language profile: pairs with base.

## 3.0.0

- Minimal block (libo, 2026-12-02: "Codeowner protected paths should be minimal and be just the essential human
  approval scopes"): `/.github/CODEOWNERS`, `/.github/workflows/`, `/ci/`, `/.standards/`, `wrangler.toml`, `auth/`,
  `*secret*`. Drops the broad `/.github/` (only CODEOWNERS and workflows stay owned; ci-local >= 1.5.0 gates only
  `.standards/ci-local`, so other `.github/` files need no owner) and `migrations/`. Prices, telemetry/privacy files
  and hosting/access config are repo-local lines; claims on paid/affiliate pages are held by the loop's Needs Human
  label. Item 5 now requires `/.github/workflows/` (not `/.github/`) to be CODEOWNERS-gated. Major: a follower on 2.x
  whose CODEOWNERS owns `/.github/` but not `/.github/workflows/` newly fails item 2 and 5 until it takes the block.

## 2.0.0

- Block adds `/ci/` and `/.standards/` (owner `@HelloHowAreYouHaveANiceDay`). ci-local 1.4.0 takes the code owner's
  approval of the commit as the approval of a CI-file change, replacing the `ci-manifest-approved` label, so every
  path ci-local guards (`ci/`, `.standards/ci-local/`, `.github/`) must be owner-reviewed. Major: a follower whose
  CODEOWNERS lacks the new lines newly fails `gate.mjs --offline` until it adds them (libo go, 2026-11-19).

## 1.1.0

- New item 7 and data file `settings.json`: repo settings `allow_auto_merge` and `delete_branch_on_merge` must be true
  (GitHub auto-merge replaces factory-side merge polling). `gate.mjs --repo` reads them from `GET repos/<r>`; an
  unreadable value fails. The offline CODEOWNERS check and the block/ruleset are unchanged.

## 1.0.0

- First release (factory slice 15). Block = the 2026-10-29 sensitive-paths policy (`/.github/`, `/.github/CODEOWNERS`,
  `wrangler.toml`, `auth/`, `*secret*`, `migrations/`). Ruleset = deletion + non_fast_forward + pull_request with
  code-owner review, stale approvals dismissed, no approval count, admin-role bypass. Items 1-6 as in RULES.md.
