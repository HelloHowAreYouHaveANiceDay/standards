# Ruby exact-closure qualification

Scope: proposed `ruby-base@2.0.0`, built from standards main `2eb9ac1`. No merge, public release, deploy, or follower upgrade performed. `1.0.0` is unchanged. The new version directory is a proposed append-only profile snapshot in this PR, not a published GitHub release.

## Root cause and fix

Factory PR #304's `ruby-activation-drift.json` showed rubocop-ast 1.54.0, parser 3.3.14.0 and regexp_parser 2.13.4 activating instead of the declared pins; Racc was outside the declared closure. `--conservative` did not constrain multi-gem install dependency resolution, and executing the RuboCop file did not constrain RubyGems activation. A successful lint exit or presence of the pinned gemspecs was insufficient.

The installer now uses explicit `--install-dir` and `--ignore-dependencies`; the manifest includes every runtime dependency edge (adding Racc, JSON and base64 without changing previous pins). The new Ruby entry point validates every installed private gemspec's runtime edges, then activates the exact graph dependency-first before loading RuboCop. Missing/incompatible dependency pins fail closed. The regression also installs the three known newer versions into a warm cache and proves activation remains exact.

`2.0.0` follows README semver: stricter validation and native JSON/Racc builds can newly fail an existing environment. No lint rule or acceptance check was relaxed.

## Actual execution

- Native Ruby 3.4.13 arm64, new private HOME and gem cache; network installation of all 17 declared gems.
- `red.log`: regression failed on activated rubocop-ast 1.54.0 != 1.51.0 before the fix.
- `native.log`: proposed versioned snapshot passes exact installed-set, every gemspec edge, all activated pins, policy, RuboCop, warm-cache, missing-Racc rejection, and duplicate-dependency activation tests. Minitest 5.25.4 is installed as a separate follower dependency: 1 run, 1 assertion, zero failures/errors/skips.
- `activation.json`: actual loaded versions after the contaminated warm-cache run, zero drift.
- `unit.log`: 408 tests; 406 pass, zero failures, two explicit opt-in/environment skips (including the native test, which is run separately above).
- `fixtures.log`: exit zero, 29 fixtures / 600 synced files hashed. This existing suite uses the older Ruby profile and may skip unavailable runtimes; it is not the native closure proof.
- Append-only and version checksums pass; no existing profile directory changed.
- This kit does not contain a root `.standards/check.mjs`; its declared gates are in `ci/suites.json`. Invoking that absent root checker fails with MODULE_NOT_FOUND; it was not substituted for the real gates.

Native reproduction (Ruby must have its native build toolchain):

```sh
TMPDIR="$HOME/.hermes/cache/scratch" \
RUBY_NATIVE_TEST=1 RUBY=/path/to/ruby \
node --test tests/profile-ruby-native.test.mjs
```

To qualify source instead of the proposed versioned snapshot, set `RUBY_PROFILE_DIR="$PWD/src/profiles/ruby-base/.standards/ruby-base"`.

The conda Ruby used here has compiled-in CC `arm64-apple-darwin20.0.0-clang`, which is absent on this host. For qualification only, a private scratch PATH alias points that name to the installed Apple clang and `SDKROOT=$(xcrun --show-sdk-path)` supplies headers. Initial native builds failed until both were supplied. No system Ruby/compiler configuration was modified. This is an explicit host provisioning prerequisite, not a profile bypass.

The broad fixture suite initially failed because the shell selected a newer Go unsupported by the pinned linter and lacked .NET on PATH. It passes with `GOTOOLCHAIN=go1.23.12`, `DOTNET_ROOT=$HOME/.dotnet`, and that SDK on PATH. These are execution environment fixes, not gate changes.

## Remaining source-version followups

After owner review and merge of this standards PR (not authorized here):

1. Followers still on `ruby-base@1.0.0` must explicitly adopt `2.0.0` with `sync.mjs bump ruby-base --major` / manifest update + sync, regenerated vendored sums, and their own full native gates. A within-major bump intentionally does not pick this up.
2. Factory readiness must pin the merged standards revision and select `ruby-base@2.0.0`, then rerun its actual profile entry point, not plain `require 'rubocop'`. The old observational helper intentionally does not activate pins and cannot validate the new launcher on its own.
3. Service provisioning must supply a working compiler/make/SDK/Ruby headers. Rerun dependency installation, actual project lint/tests under the service account and each supported author/judge sandbox before declaring portfolio readiness. This evidence is an isolated owner-account native qualification only, not service identity or sandbox qualification.
4. Other hosts/Ruby versions, especially Windows native compilation, remain unqualified by this Mac-only run.
