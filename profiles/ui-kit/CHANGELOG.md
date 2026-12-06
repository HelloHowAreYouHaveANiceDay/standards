# ui-kit

## 1.3.2

- Make motivated visuals, user-language copy, useful observed status, hierarchy before containers, functional labels/icons
  and product-specific identity first-pass requirements in local worker policy and the central review rubric.
- Require rendered desktop/phone and loading/empty/error inspection before presenting UI work as complete. Preserve
  accessibility, useful feedback, verified privacy facts and approved identities. No checker or token-contract change.

## 1.3.1

- Ship concise local worker policy, including the existing manual decisions and the limits of automated checks. No checker behavior change.

The org UI design standard: one shared token contract (role names, WCAG AA floors for contrast, focus, motion and touch
targets, a 4px grid) and a naming standard, applied to every property's own brand pack (spec: wiki
`projects/spec--ui-design-standard.md`). `lint.mjs` rules UK1-UK15 read the follower's `design/pack.json`. Pairs with base.

## 1.3.0

- Funnel and layout contract for the visual audit (wiki `projects/spec--funnel-visual-audit.md` D8, D9, AC7). Three new
  rules, all WARN (minor release: no unchanged follower newly fails); they flip to FAIL in 2.0.0 with UK4/UK5/UK9:
  - UK13: a `data-ui-role` value in `sources` that is not a contract role (or not exactly one name).
  - UK14: a `@media`/`@container` width in `sources` (stylesheets, `<style>` blocks, CSS-in-JS strings) whose length is
    not in `pack.json` `breakpoints` (px/rem/em at 16px, within 1px so `max-width: 639px` and `39.98rem` pass), that
    reads `var()`, or uses another unit; waiver `ui-kit: breakpoint -- <reason>`. Also warns when a
    `--ui-breakpoint-<key>` token differs from the block, and once when the pack has no `breakpoints` block (then widths
    are not checked). A malformed block warns, never fails.
  - UK15: `position: fixed|sticky` inside a narrow `@media` (upper bound <= 640px) with no `max-height`/`height`/
    `max-block-size`/`block-size` in the same rule; waiver `ui-kit: sticky-height -- <reason>`.
- `contract.json`: `roles` (`result`, `offer`, `offer-cta`, `price`, `sticky-offer`, `checkout-panel`,
  `checkout-heading`, `checkout-total`, `payment-frame`, `delivery-list`), `layout` (default breakpoints 40/48/64/80rem,
  rem = 16px, 1px tolerance, narrow = 640px), category `breakpoint` (roles `sm md lg xl` plus the pack's own breakpoint
  keys), size roles `page-max`, `measure`, `viewport-floor`. UK8 accepts these names.
- `pack.json` gains an optional `breakpoints` block. `templates/pack/`: `pack.json` has the default block, `tokens.css`
  declares `--ui-breakpoint-sm|md|lg|xl` and the three layout size tokens.
- `ui-gen.mjs` lists `--ui-breakpoint-*` tokens in a "Breakpoints" group when the pack declares any.
- RULES.md: UK13-UK15 rows, sections "Funnel roles (UK13)" and "Breakpoints (UK14, UK15)". `docs/ui-kit.md`: P13-P15,
  checklist items 10-12, section 6c.
- Exports for the `ui-audit` profile and tests: `lengthPx`, `breakpointProblems`, `widthFeatures`; `checkPublicName`
  takes an optional third argument (breakpoint keys).

## 1.2.1

- Fix: a theme's bare selector now matches only rules outside at-rules. In 1.2.0 a rule inside `@media` was also keyed by its bare selector, so `@media (prefers-color-scheme: dark) { :root {...} }` fed the light theme's `:root`: the light theme resolved to the dark values, UK3 checked the wrong colours and UK10 rejected a correct mark. A theme entry written `<at-rule> <selector>` still matches inside its at-rule. `ui-gen.mjs` reads the same resolved model from `lint.mjs` and `contrast.mjs` only receives resolved colours, so both are fixed by this one change. A follower that relied on the bleed (a dark entry written as a bare selector, rule inside `@media`) must write the entry as `@media (...) <selector>`.
- Fixtures: `ui-kit` fixture steps for the `@media` dark block (OK with the at-rule entry, FAIL on 1.2.0), and `tests/profile-ui-kit-121.test.mjs`.
- RULES.md: the theme-entry matching rule is stated.

## 1.2.0

- Brand rules UK9-UK12 in `lint.mjs` (zero-dep XML tokenizer, PNG IHDR and ICO directory readers, light-theme token resolution shared with UK2/UK3): UK9 `brand` block in `pack.json` plus required `design/brand/` files (WARN while no `brand` block exists, FAIL when present but wrong), UK10 SVG hygiene and logo colours equal to `brand.colors` tokens, UK11 raster sizes from headers, UK12 `brand.served` copies byte-equal to their masters. WARN-when-absent flips to FAIL in 2.0.0 with UK4/UK5.
- `contract.json` gains the `brand` schema (directory, required files, clearspace and min-size bounds, PNG sizes).
- `ui-gen.mjs` writes `brand.html` (logo on every theme with the variant R6 picks and its contrast, clear space, minimum size, colour, misuse grid from the real mark, icons, og, Logo/Imagery/Assets from DESIGN.md) and copies `design/brand/*` to `<out>/brand/` when the pack has a `brand` block; `index.html` links it. All generated output is pure ASCII (non-ASCII DESIGN.md text becomes character references).
- `templates/pack/` gains `brand/mark.svg` and `brand/mark-mono.svg` (neutral circle) and a `brand` block in `pack.json`; DESIGN.md template gains `## Logo`, `## Imagery`, `## Assets`. New `placeholder-rasters.mjs` writes neutral placeholder rasters (a profile never vendors binary files, so they are generated, not shipped).
- `docs/ui-kit.md` section 6b: the org misuse list and the brand review rubric. RULES.md: `## Brand (UK9-UK12)`.

## 1.1.2

- `pack.json` gains `hostSet: ["size-range-steps"]`: roles the pack documents as host-set (Broadsheet `--ui-size-range-steps`, set per range input). UK8 allows `sources` to declare or `setProperty()` only those `--ui-*` names; every other public name is still refused.
- `pack.json` gains `exclude: [globs]` applied to `sources` for UK5 and UK8; default `**/*.test.*`, `**/*.spec.*`, `**/__fixtures__/**` (setting it replaces the default).
- Not a kit change: a Broadsheet ghost button cannot turn off its hover tint. That is a Broadsheet (bimisland `packages/broadsheet`) issue.

## 1.1.1

- `ui-gen.mjs` `<title>` used a non-ASCII middle dot; it now emits `&middot;`. Every vendored ui-kit file is pure ASCII (kit test `profile-ui-kit-ascii`), because followers run ASCII-only tests over the repo.
- `scripts/rename-tokens.mjs` (kit script, not vendored) accepts `"unprefixed"` / `"unprefixedKeep"` tables for own-pack followers whose names predate prefixes (`--ink`, `--bg`): exact-name renames, and any other declared unprefixed name is refused.

## 1.1.0

- New `ui-gen.mjs`: zero-dep generator for the `ui.<domain>` page (`dist-ui/`): colour swatches with per-theme contrast of the contract pairs, type/space/radius/size/shadow tokens, focus and reduced-motion demo, base elements, extension roles, Voice and Look from `DESIGN.md`, optional Storybook link, theme toggle when the pack declares dark.
- New `contrast.mjs`: the colour parser, ratio and `pairResults()`/`inkResults()` shared by `lint.mjs` (UK3) and `ui-gen.mjs`, so the page cannot show a pass the lint fails. `lint.mjs` behaviour is unchanged except UK1 now rejects a non-https `"storybook"` in `pack.json`; it also exports `subst`, `isExtensionName` and an `out.model` hand-off.
- `docs/ui-kit.md` section "Publishing ui.<domain>" (Cloudflare Workers static assets recipe, docs only).

## 1.0.0

- First release. `contract.json` (required `--ui-*` roles, contrast pairs, floors), zero-dep `lint.mjs`:
  UK1 pack manifest and vendored-pack checksums (FAIL), UK2 required roles per theme / 4px space / touch 44px / focus
  ring 2px (FAIL), UK3 AA contrast pairs per theme (FAIL), UK4 ink and type-size budgets (WARN), UK5 colour literals
  outside the pack (WARN), UK6 `:focus-visible` reading `--ui-color-focus` (FAIL; `outline: none` without one WARN),
  UK7 motion with no reduced-motion guard (FAIL), UK8 naming: `--ui-<category>-<role>[-<variant>][-<state>]`, declared
  extensions, private `--<prefix>-*` only in token files, `--_*` locals (FAIL).
- `templates/pack/` (neutral grey pack: `pack.json`, `tokens.css`, `base.css`, `DESIGN.md`) that the adopting card copies
  to `design/`; the profile never writes `design/` itself.
- Kit script `scripts/rename-tokens.mjs`: applies a per-pack old->new table in one pass and refuses unmapped names.
- UK4 and UK5 are WARN here and flip to FAIL in 2.0.0 once wave 1 is clean.
