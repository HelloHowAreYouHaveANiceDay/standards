# ui-kit rules (vendored from HelloHowAreYouHaveANiceDay/standards; do not edit)

The org UI standard: one token contract and naming scheme shared by every property, each property keeping its own look
(its "pack"). Gate: `node .standards/ui-kit/lint.mjs`, run by `node .standards/check.mjs`; offline, no network. The
profile writes only `.standards/ui-kit/`; the follower owns `design/`. Starting point for a new pack:
`.standards/ui-kit/templates/pack/` (copy it to `design/`). Review rubric: the kit's `docs/ui-kit.md`.

| Rule | 1.3.0 | Fails when | Source |
|---|---|---|---|
| UK1 | FAIL | `design/pack.json` is missing or malformed; a file it names is missing; an optional `"storybook"` is not an https URL; a vendored pack's files differ from its `SHA256SUMS`, or its `pack.json` name/version differs from the pin | spec N, D |
| UK2 | FAIL | a required role is missing in a declared theme (dark themes assign every colour again), or a colour has alpha or cannot be read; `--ui-space-*` is not a 4px multiple; `--ui-size-touch-min` < 44px; `--ui-size-focus-ring` < 2px | WCAG 2.5.5, 2.4.13; spec B |
| UK3 | FAIL | a contrast pair is under its floor in any declared theme: `text`, `text-muted` vs `background` and `panel` 4.5; `border` vs `background` 3; `on-primary`/`primary` 4.5 and `primary` vs `background` 3; `on-alert`/`alert` 4.5 and `alert` vs `background` 4.5; `spot`, `focus` vs `background` 3; any extension ending `-ink` or `-text` vs `background` 4.5 | WCAG 1.4.3, 1.4.11 |
| UK4 | WARN | distinct colours in a theme exceed `budgets.inks`, or distinct font sizes exceed `budgets.sizes` | spec A (P7) |
| UK5 | WARN | a colour literal (`#hex`, `rgb()`, `hsl()`) in `sources` outside the pack files, without `ui-kit: raw-color -- <reason>` on its line or the line above | spec A (P1) |
| UK6 | FAIL / WARN | FAIL: no `:focus-visible` rule reads `var(--ui-color-focus)`. WARN: `outline: none\|0` in a file with no `:focus-visible` | WCAG 2.4.7 |
| UK7 | FAIL | `transition`, `animation` or `scroll-behavior: smooth` with no `prefers-reduced-motion` anywhere in the pack files and sources | WCAG 2.3.3 |
| UK8 | FAIL | a token name outside the naming shapes below; an undeclared `--ui-*` extension; in `sources`: a read of a private `--<prefix>-*` or of an undeclared `--ui-*`, a declaration or reassignment of a `--ui-*` name, or any declared custom property other than `--_*` | spec N |
| UK9 | WARN when no `brand` block; FAIL when present but wrong | the `brand` block is malformed (no `name`, `clearspace` outside 0.25-1, `min_px` under 16, a `colors` entry the pack does not declare, a `served` target outside `design/brand/`), or a required file is missing (`mark.svg`, `mark-mono.svg`, `favicon.ico`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `og.png`, and `logo-mono.svg` when `logo.svg` exists) | brand spec R2, R4, R5 |
| UK10 | FAIL | an SVG master is not well-formed XML, has no root `<svg viewBox>`, or has `<script>`, `on*=`, `<foreignObject>`, `<image>`, `<text>` or an external `href`/`url(http`; a `fill`/`stroke`/`stop-color` in `mark.svg`/`logo.svg` is not `none`, `currentColor` or a hex equal to a `brand.colors` token (light theme); a `-mono` file uses anything but `currentColor`/`none` | brand spec R3, R6 |
| UK11 | FAIL | from the PNG/ICO headers: `apple-touch-icon.png` is not 180x180, `icon-192.png` not 192x192, `icon-512.png` not 512x512, `og.png` not 1200x630, `favicon.ico` has no 32x32 entry, or a file is not the format its extension says | brand spec R10 |
| UK12 | FAIL | a `brand.served` path is missing or not byte-equal (sha256) to its `design/brand/` master | brand spec R12 |
| UK13 | WARN | a `data-ui-role` value in `sources` (attribute, `[data-ui-role=...]` selector, `setAttribute`, `dataset.uiRole`) is not one of the funnel roles below, or holds more or fewer than one name; bound expressions are skipped | funnel audit spec D9 |
| UK14 | WARN | a `@media`/`@container` width or inline-size condition in `sources` has a length that is not in `pack.json` `breakpoints` (px, rem or em at 16px; within 1px, so `max-width: 639px`, `639.98px` and `39.98rem` count as 640px), reads `var()`, or uses another unit; no `ui-kit: breakpoint -- <reason>` on its line or the line above. Also: a `--ui-breakpoint-<key>` token that differs from `breakpoints.<key>`; a malformed block. With no `breakpoints` block: one WARN, widths not checked | funnel audit spec AC7 |
| UK15 | WARN | a rule inside a narrow `@media` (upper width bound <= 640px: `max-width: 639px`, `width < 40rem`) sets `position: fixed` or `sticky` and no `max-height`, `height`, `max-block-size` or `block-size` in the same rule; no `ui-kit: sticky-height -- <reason>` on the rule's or the declaration's line or the line above | funnel audit spec D6 (320x568) |

UK4 and UK5 are WARN in 1.0.0 and flip to FAIL in 2.0.0 once the first wave of followers is clean. Only names declared in
the repo are checked, so third-party reads (`--tw-*`, Radix, Storybook) pass. A missing `brand` block (UK9) is WARN until
2.0.0 too, so a follower does not go red on a minor bump. UK13-UK15 (1.3.0) are WARN for the same reason and flip to
FAIL in 2.0.0 (UK14's "no breakpoints block" WARN becomes a FAIL then).

## Funnel roles (UK13)

Each funnel part a site shows is marked with one `data-ui-role` name from this closed list (`contract.json` `roles`). The
`ui-audit` profile finds parts by these names, so one runner fits every site; a role it needs and cannot find is reported,
never guessed. Use one name per element, the exact string, on the element the description names.

| Role | Marks |
|---|---|
| `result` | the answer block the visitor came for (lookup result, report summary): the first thing the funnel shows after input |
| `offer` | the block that offers the paid product (card or section, including its copy) |
| `offer-cta` | the control inside an offer that starts checkout (button or link) |
| `price` | the element that shows the amount the buyer pays, next to the offer or in the panel |
| `sticky-offer` | the fixed or sticky offer bar shown at narrow widths (keep its height capped, UK15) |
| `checkout-panel` | the container that holds checkout (modal, sheet, drawer or page section) |
| `checkout-heading` | the heading of the checkout panel (its accessible name) |
| `checkout-total` | the total shown inside the checkout panel before payment |
| `payment-frame` | the payment provider's iframe or its host element (Stripe Elements / Checkout); audits mask it |
| `delivery-list` | the list of what the buyer gets (deliverables, files, emails) on the offer or thanks step |

Adding a role is a minor release of the kit; renaming one is major.

## Breakpoints (UK14, UK15)

```json
"breakpoints": { "sm": "40rem", "md": "48rem", "lg": "64rem", "xl": "80rem" }
```

- Optional `breakpoints` block in `design/pack.json` (a converging pack inherits the vendored pack's block unless it sets
  its own): names (lowercase kebab) to px or rem lengths. The default above is 640/768/1024/1280px; a pack may set its
  own names and values. Below `sm` is "narrow": one column, sticky offer bar allowed.
- `var()` does not work inside `@media` or `@container` conditions (and `@custom-media` is not supported), so queries
  write the length and the lint reads this list. Prefer range syntax (`width < 40rem`, `width >= 40rem`) over
  `max-width: 639px` pairs; both pass.
- Optional tokens `--ui-breakpoint-sm|md|lg|xl` (and `--ui-breakpoint-<key>` for the pack's own keys) carry the same
  values for JS (`matchMedia`) and documentation. UK14 warns when a token and its pack.json entry differ.
- Layout size roles (optional): `--ui-size-page-max` (page shell max width), `--ui-size-measure` (text line length, e.g.
  `70ch`), `--ui-size-viewport-floor` (`20rem`, the 320px WCAG 1.4.10 reflow width).
- A width that must stay off the list (a third-party widget) carries `/* ui-kit: breakpoint -- <reason> */` on its line
  or the line above. A deliberate full-height fixed layer at narrow widths carries `ui-kit: sticky-height -- <reason>`.
- Read for UK15: stylesheets in `sources` and `<style>` blocks of markup/component files (html, astro, vue, svelte, njk);
  CSS-in-JS strings are read by UK14 only. A fixed/sticky rule outside any narrow `@media` is not checked.

## Brand (UK9-UK12)

A property's brand book is data in its repo: logo files with fixed names in `design/brand/` plus a `brand` block in
`design/pack.json` (own and converging packs alike). Nothing is configurable but the block.

```
design/brand/
  mark.svg  mark-mono.svg                          required (mono = currentColor only)
  logo.svg  logo-mono.svg                          optional lockup; if logo.svg exists, logo-mono.svg is required
  favicon.ico (has 32x32)  apple-touch-icon.png (180x180)  icon-192.png  icon-512.png  og.png (1200x630)   required
```

```json
"brand": {
  "name": "checkmyfloodzone",
  "wordmark": { "font": "--ui-font-sans", "weight": 700 },
  "clearspace": 0.5,
  "min_px": 16,
  "colors": ["--ui-color-primary", "--ui-color-text"],
  "assets": ["water-line mark", "risk scale colours"],
  "served": { "public/favicon.svg": "design/brand/mark.svg", "public/og-default.png": "design/brand/og.png" }
}
```

- `name` is the display name, used with exactly this casing. `clearspace` is a fraction of the mark height (0.25-1,
  default 0.5). `min_px` is the mark height in px (at least 16, default 16). `wordmark` names the font token for the text
  lockup, used only when there is no `logo.svg`. `assets` are the 1-3 distinctive assets the property keeps.
- `colors` lists tokens the pack declares. Fills and strokes in `mark.svg`/`logo.svg` must equal their light-theme
  values, so a token change fails UK10 until the logo changes with it.
- `served` maps each path the site serves to its master in `design/brand/`; UK12 compares sha256, so the master is the
  only copy anyone edits.
- Not checked: taste, uniqueness, og byte size, per-theme logo contrast (the generated brand page shows it).
- A profile never vendors binary files. `node .standards/ui-kit/placeholder-rasters.mjs [out-dir]` writes a neutral
  placeholder `favicon.ico`, touch icon, 192/512 icons and `og.png` for a new property; replace them with renders of the
  real mark. The template's `brand/` folder has the placeholder `mark.svg` and `mark-mono.svg`.

## Naming (UK8)

```
public:   --ui-<category>-<role>[-<variant>][-<state>]    read by app code
private:  --<prefix>-<name>                                read only by the pack's own token files
local:    --_<name>                                        component scratch, never in a token file
```

- Categories (closed list): `color font font-size space size radius shadow breakpoint`. Adding one is a minor release
  (`breakpoint`: 1.3.0; roles `sm md lg xl` plus the keys of the pack's `breakpoints` block).
- Order is role, variant, state. Variants: `muted subtle strong` or a step number. States, always last: `hover active
  selected disabled`. `on-<role>` is the text colour on a `<role>` fill.
- Lowercase kebab, segments `[a-z0-9]+`. The prefix is 2-5 letters, set in `pack.json`; `ui` is reserved.
- A pack's domain scale (cmfz `risk`, Broadsheet `series`) is declared by name under `extensions` in `pack.json`:
  `--ui-color-risk-1`, `--ui-color-risk-1-ink`. Undeclared `--ui-*` names fail.

## Required roles (`contract.json`)

`--ui-color-` `background panel text text-muted line border primary on-primary alert on-alert spot focus`;
`--ui-font-sans` (`serif`, `mono` optional); `--ui-space-1` .. `--ui-space-6`; `--ui-size-touch-min`, `--ui-size-focus-ring`.
Optional (1.3.0): `--ui-size-page-max`, `--ui-size-measure`, `--ui-size-viewport-floor`, `--ui-breakpoint-sm|md|lg|xl`.

## pack.json

Own pack: `{pack, prefix, version, themes: {light: [selectors], dark?: [selectors]}, extensions, budgets: {inks, sizes},
tokens: [files], base?: [files], sources: [globs]}`. Converging pack (vendored shared pack, e.g. Broadsheet): `{pack,
version, vendor: "design/vendor/<pack>/<version>", tokens: [own file], extensions, sources}`; themes, prefix and budgets
come from the vendored `pack.json`, and the follower's own tokens set only `--ui-color-spot` and its declared extensions.
The vendored folder carries `SHA256SUMS` over every file but itself.

Optional keys (1.1.2): `exclude: [globs]` removes files from `sources` before UK5/UK8 read them (default `**/*.test.*`,
`**/*.spec.*`, `**/__fixtures__/**`; setting it replaces the default). `hostSet: [role, ...]` lists kebab role names
(`"size-range-steps"` = `--ui-size-range-steps`) that the pack documents as set by the host in source files; UK8 lets
`sources` declare or `setProperty()` only those `--ui-*` names, still never any other public name. `breakpoints: {name:
length}` (1.3.0) is the width list UK14 reads (section "Breakpoints").

A theme entry is a selector (`:root`, `:root[data-theme="dark"]`) or an at-rule prelude plus selector
(`@media (prefers-color-scheme: dark) :root:not([data-theme="light"])`). `tokens` files are read in order, later wins.
A bare selector matches only rules outside every at-rule; a rule inside `@media` is matched only by an entry that
names the at-rule (1.2.1). So `@media (prefers-color-scheme: dark) { :root {...} }` is the dark entry
`@media (prefers-color-scheme: dark) :root`, and it no longer feeds the light `:root`.

## Rename codemod (kit script, not vendored)

`node <kit>/scripts/rename-tokens.mjs --table <table.json> [--root <repo>] [--write]` rewrites a pack's old names to the new
ones from a fixed table (`{from: "<old prefix>", map: {old: new}, keep: [...]}`) and refuses, writing nothing, when an old-prefix name
is not in `map` or `keep`. Run it as one commit, separate from any look change.

## ui.<domain> page (`ui-gen.mjs`)

`node .standards/ui-kit/ui-gen.mjs [repo-root] [--out dist-ui]` writes `index.html`, `pack.css` and `ui.css`: swatches with the contrast of each contract pair per theme (the same `contrast.mjs` functions UK3 calls), type/space/radius/size tokens, focus and reduced-motion demo, base elements, extension roles, `## Voice` and `## Look` from `design/DESIGN.md`, the optional `storybook` link and a theme toggle when a non-light theme is selected by `[data-theme="..."]`. With a `brand` block (1.2.0) it also writes `brand.html` (logo on every theme with the variant chosen and its contrast, clear space, minimum size, colour, the misuse grid rendered from the real mark, icons, og, `## Logo`/`## Imagery`/`## Assets` from DESIGN.md), copies `design/brand/*` to `<out>/brand/`, and links it from `index.html`. Output is pure ASCII. Exit 1 while the pack fails lint, UK9-UK12 included (pages still written). Deploy recipe: the kit's `docs/ui-kit.md` "Publishing ui.<domain>".

## Manual review and owner decisions

Read before changing `design/`, UI code, brand identity or distinctive assets. These decisions are not lintable; green UK checks do not constitute owner approval (kit `docs/ui-kit.md`, review rubrics).

### First-pass craft: copy, status and composition

Apply while drafting, not only at final review. Every mark must clarify hierarchy, state, action or the property's
identity. Do not add effects merely because a screen looks plain. Before calling a UI PR complete, inspect the rendered
desktop and phone task flow, including loading, empty and error states; fix these smells and note material removals or
justified exceptions in the PR. Lint does not judge copy, composition or taste.

- Write the user's action/outcome, not prompt residue, database labels or implementation details. Keep verified privacy
  or capability facts that affect trust; "Files stay on this device" is not the same as backend jargon.
- Use specific, literal nouns and verbs. Remove generic slogans and help that only repeats a button; retain necessary
  labels, instructions, units, constraints and recovery guidance.
- Show only observed, useful status. No fake LIVE/VERIFIED/SYSTEM READY furniture or pulsing static badges. Saved and
  Connected are valid when they resolve uncertainty. Motion must communicate something and meet reduced-motion rules;
  a pack's stricter no-motion policy still applies.
- Establish hierarchy with alignment, spacing, type and rules before adding cards. Remove nested boxes, decorative
  tabs and equal-priority card walls that bury the answer/action; keep containers that represent real groups.
- Remove redundant uppercase/mono eyebrows and decorative emoji in headings/controls. Keep useful categories, field
  labels, metadata, mono compared figures and functional icons from the pack's one family.
- Match the product's audience/job, not a generic purple template or its oatmeal/serif/mono counter-template. Preserve
  approved distinctive assets and own-pack identities; do not impose Broadsheet everywhere.

These are manual requirements, not new lint rules or blanket bans on colors, typefaces, cards or kickers. Remove
ornaments before labels, focus, usable targets or recovery. Accessibility floors, pack contracts and owner decisions
remain in force. Full examples: standards `docs/ui-kit.md` section 4a.

### Owner decisions

Every new or changed mark, spot colour or name needs libo or pyline's approval on the generated brand page. The design card proposes two directions (`design/brand/` files plus `brand.html`, screenshots for the PR); the owner picks one and an implementation card applies it. Workers supply the alternatives and result notes, never self-approve. The kit rubric names Opus for proposal and Sonnet for application; those model names do not themselves approve any design.

Review: the mark reads at 16px, works in one colour, is unique in its category (search competitors), uses a stated grid/simple shapes, avoids well-known look-alikes, and matches the property's voice and exact `brand.name` casing.

Codifying an existing mark (moving files into `design/brand/` and recolouring to token values with no visible change) needs no review; its PR carries before/after screenshots of the header and favicon. This exception is not permission for a visible redesign. Each property names 1-3 distinctive assets in `brand.assets` and keeps them; changing one needs an evidence-based reason and an owner decision. Imagery uses the property's own screenshots, data and diagrams, never a third party's mark; og is 1200x630 with mark/lockup and page title in pack colours.

UI review: state has a word, edge or pattern, not hue alone; weight never carries state. Check coarse-pointer targets, accessible icon-only names and one icon family, extension-role documentation and dark-theme assignments/contrast. Converging repos change only their spot/extensions, not `design/vendor/`. Public-name renames are separate from look changes and update smoke/tests too.

Funnel review: roles sit on measured controls, not wrappers; hidden desktop/mobile duplicates both carry roles with only one visible. Sticky offer shows the price and one CTA only, never covering the result's first line at 320x568 or 844x390 landscape; keep the first-viewport answer and CTA visible. Justify pack breakpoints in `DESIGN.md` `## Look`; a waived width names the third-party component forcing it. New funnel parts need a kit role, not a local invention. Browser/visual review and owner decisions remain separate from offline lint and its WARN levels.
