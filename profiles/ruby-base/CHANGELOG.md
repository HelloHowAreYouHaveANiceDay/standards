# ruby-base

Ruby (e.g. SketchUp extensions): RuboCop 1.92.2 + rubocop-sketchup 2.2.0 for lint and Layout formatting, the whole gem
closure exact-pinned and installed into the standards cache by a zero-dependency node runner (uses the Ruby already on
PATH; no Bundler or Gemfile). Follower `.rubocop.yml` inherits the vendored one. Pairs with base.

## 2.0.0

- Fix exact closure installation: install only declared versions, without independently resolving floating transitive dependencies.
- Add missing runtime dependency pins: Racc 1.8.1, JSON 2.9.1, base64 0.2.0. Preserve all existing pins.
- Activate the validated private gem graph dependency-first before loading RuboCop; fail closed on an undeclared/incompatible edge. Newer duplicates in a warm cache cannot override pins.
- Major per the kit's semver policy: strict closure validation and native JSON/Racc installation can newly fail an existing environment. A C compiler and Ruby development headers are now required even on Ruby >= 3.3.
- Native regression qualification covers empty HOME/cache, installed and activated versions, runtime edges, contaminated warm cache, policy, RuboCop and a separate Minitest project dependency.

## 1.0.0

- First release (prior art: rubocop-sketchup README, RuboCop docs "Configuration"). Pins: rubocop 1.92.2,
  rubocop-sketchup 2.2.0 + dependency closure. Gate: `policy` (follower config inherits the vendored one; every
  `rubocop:disable` carries a reason; no `rubocop:todo`), `rubocop` (no autocorrect). TargetRubyVersion 3.2
  (SketchUp 2024-2026). No type checker (open fork).
