# UI design standard (`ui-kit`)

Applies to every STG property with a UI. One shared contract and naming scheme; each property keeps its own look
(its **pack**) unless it is listed as converging on the Broadsheet pack. Enforced offline by the `ui-kit` profile
(`.standards/ui-kit/lint.mjs`, rules UK1-UK15, see its RULES.md). Spec: wiki `projects/spec--ui-design-standard.md`.
This page is the review rubric for what the lint cannot check.

## 1. What a property has

```
design/
  pack.json        manifest: pack, prefix, version, themes, extensions, budgets, breakpoints, sources   (lint input)
  DESIGN.md        the pack's look, voice, budgets (own pack); absent for a converging repo
  tokens.css       own pack: public --ui-* assigned from private --<prefix>-*
                   converging repo: ONLY --ui-color-spot and declared extensions
  base.css         optional: focus, reduced-motion, element defaults
  vendor/<pack>/<version>/   converging repo: the pinned shared pack + SHA256SUMS
```

A profile never writes `design/`. A new pack starts from `.standards/ui-kit/templates/pack/` (a neutral grey pack that
passes the lint as copied once the prefix is set), so a property is conformant on day one and gets its look later.
Framework CSS that needs the tokens imports `design/tokens.css`; no copy.

## 2. Naming

`--ui-<category>-<role>[-<variant>][-<state>]` is the only thing app code reads. `--<prefix>-*` is private to the pack's
own token files; `--_*` is component-local. No aliases and no mapping file: when a name changes, the follower renames in
the same PR with `scripts/rename-tokens.mjs` (one commit, separate from any look change). Renaming a public name is a
major version of the pack. Full grammar: RULES.md.

## 3. Principles (every property, every pack)

| # | Principle | Checked by |
|---|---|---|
| P1 | **Roles, not values.** App code reads `--ui-*`; it writes no colour, font stack or size literal, reads no private name, redefines no `--ui-*` name. | UK5, UK6, UK8 |
| P2 | **Meaning is never hue alone.** State and status carry a word, an edge or a pattern (WCAG 1.4.1). | review |
| P3 | **Weight never carries state.** | review |
| P4 | **AA contrast floors.** Text and `text-muted` 4.5:1 on every surface role; `on-*` text 4.5:1 on its fill; borders, focus and `primary`/`spot` marks 3:1. AAA is a Broadsheet pack rule, not the org floor. | UK3 |
| P5 | **Visible focus.** `:focus-visible` uses `--ui-color-focus`, at least 2px, offset; `outline: none` only beside a replacement. | UK6 |
| P6 | **Motion is optional.** Behind `prefers-reduced-motion: no-preference`, or with a `reduce` override. | UK7 |
| P7 | **Budgets are declared and kept** (ink count, type sizes); the numbers are the pack's own. | UK4 |
| P8 | **One spacing grid**, 4px unit. | UK2 |
| P9 | **Touch targets** >= 24px (AA) and >= 44px under a coarse pointer. | UK2 (token), review |
| P10 | **One icon family per pack**; icon-only controls have an accessible name. | review |
| P11 | **Every mark earns its place.** Decoration must clarify hierarchy, state, action or the property's identity, not merely make a screen look finished. | review |
| P12 | **Dark is a second assignment of the same names**, never component branches; it passes P4 again. Dark is optional per pack. | UK2, UK3 |
| P13 | **One breakpoint list per pack.** Media and container queries use the widths in `pack.json` `breakpoints` (default 640/768/1024/1280px), range syntax preferred; anything else is waived with a reason. | UK14 |
| P14 | **Fixed and sticky layers stay small on phones.** At narrow widths a sticky offer bar caps its height and never hides the first-viewport answer or CTA (320x568). | UK15, review |
| P15 | **Funnel parts are named.** Result, offer, CTA, price, sticky bar, checkout panel, heading, total, payment frame and delivery list carry their `data-ui-role` so the audit can find them. | UK13, ui-audit |

A pack may vary values, faces, radius, density, elevation, voice and declared extension roles. It may not vary the public
names and their meanings, the floors in P4-P6 and P9, or the 4px unit.

## 4. Review checklist (PRs that touch `design/` or UI code)

1. Do new colours/sizes appear only as `--ui-*` reads, with any raw literal carrying `ui-kit: raw-color -- <reason>`? (UK5)
2. Status, risk and state: is there a word, edge or pattern as well as a colour? (P2)
3. Does selected/active state change weight? It must not. (P3)
4. Tap targets under `pointer: coarse`: every control reaches `--ui-size-touch-min`. (P9)
5. Icon-only buttons: accessible name present; one icon family. (P10)
6. New extension role: declared in `pack.json` and described in `DESIGN.md` `## Extensions`; any `-ink`/`-text` reaches 4.5:1.
7. Does a dark theme exist? Then every colour role is assigned again and the lint passes there. (P12)
8. A converging repo changed only its spot and extensions, and did not edit `design/vendor/`.
9. Rename PRs: the codemod ran in its own commit, and smoke scripts and tests that match the old literals were updated.
10. New or changed `@media`/`@container`: width from `pack.json` `breakpoints`, range syntax, no `var()`; any waiver has a real reason. (UK14, P13)
11. Fixed or sticky UI at narrow widths: height capped in the same rule; on a 320x568 screen the answer and the CTA stay visible with the bar open. (UK15, P14)
12. Funnel markup: every funnel part the site shows carries its contract `data-ui-role` (one name per element); a new part needs a kit role first, not a local name. (UK13, P15)

## 4a. First-pass craft: copy, status and composition

Apply these rules while drafting the first screen, not as optional polish after implementation. Before presenting a UI
PR as complete, inspect the rendered desktop and phone task flow, including loading, empty and error states. Fix the
smells below and summarize material removals or justified exceptions in the PR; do not add a ceremonial checklist of
empty answers. Passing lint alone does not establish copy quality, useful hierarchy or design quality.

- **User language, not prompt residue.** Name the person's action and outcome, not database fields, build tools or the
  development brief. Replace "Save as known people" with "Add contacts". Keep verified facts that affect trust or a
  decision: "Files stay on this device" can matter for sensitive documents; "Powered by WebAssembly" usually does not.
- **Literal copy without repetition.** Use specific nouns and verbs instead of "Supercharge", "Unlock" or generic
  slogans. Make the button label useful before adding help that repeats it. Keep instructions, units, constraints,
  accessibility text and recovery guidance that users actually need; sparse must not become cryptic.
- **Real, useful status only.** Remove invented telemetry and decorative LIVE, VERIFIED or SYSTEM READY badges. Show
  status when it informs a decision or resolves uncertainty; Saved and Connected can be useful normal states. Never
  imply a live connection, verification or progress that the system does not actually observe. Do not pulse static
  status. Any permitted motion must communicate something and meet P6; Broadsheet's no-motion rule remains stricter.
- **Hierarchy before containers.** Use alignment, spacing, type and rules before adding bordered cards. Remove nested
  boxes, decorative tabs and repeated equal-priority cards that obscure the primary answer or workspace. Cards and
  grids remain valid for real groups and comparison; asymmetry is not a goal in itself.
- **Labels and icons earn their place.** Remove repeated uppercase/mono eyebrows that merely restate headings and
  emoji used as heading or control decoration. Keep meaningful categories, field labels, metadata, mono compared
  figures and useful icons from the pack's one family. Do not replace clear words with unexplained symbols.
- **Identity, not a counter-template.** Choose palette, type and composition for the product's audience and job. Neither
  purple gradients nor oatmeal/serif/mono styling proves quality. Preserve approved distinctive assets and own-pack
  identities; do not impose Broadsheet on unrelated properties or add effects because a page "looks too plain".

These are manual design requirements, not new lint rules or blanket bans on colors, typefaces, cards or kickers.
Remove ornaments before labels, focus indicators, usable targets or error recovery. Existing accessibility floors,
pack contracts and owner decisions remain in force.

## 4b. Design the task in the property's voice

Start with a real situation. "A reviewer has two nearly identical PDFs and needs to find the first changed page."
Sketch the screen that proves success first. Work back to what the person needs to supply and forward to what they
will do with the result. Use representative sample content, including awkward lengths and uncertain answers.

### Give the eye a starting point

Choose what someone should see first, what helps them interpret it and what they can do next. Use the pack's type
scale, contrast and spacing to make that order visible. Put a qualification closer to the claim it changes than to
the next section. Check the actual face with long headings, small labels and similar digits. On a phone, keep each
claim with its evidence and put the most useful content early in reading order.

| Task | What leads | What happens next |
|---|---|---|
| Look up an address | Show the answer with the matched address, source date and any uncertainty. | Let people correct the address. Keep the free answer readable alongside any priced report offer. Distinguish "No matching address" from a negative finding. |
| Compare documents | Give the changed pages most of the space. Label both versions and pair a change count with a location, e.g. "Change 2 of 7 · Page 4". | Put "Next change" by the count. On a narrow screen, let people switch versions at the same page and zoom. Give identical files a clear result. |
| Browse a collection | Show the differences people choose by. For a shape catalogue, use consistent viewpoints and label relative scale where it matters. | Keep filters and scroll position on return from a detail. If nothing matches, show the active filters and let people remove one. |

### Make the property recognisable in use

Carry an approved distinctive asset (§6b) into a useful moment. A catalogue's illustration style can teach people
to spot differences in silhouette. A report's typographic hierarchy can make the same finding easy to locate on
screen and in the downloaded copy. Keep the treatment consistent from first visit through repeat use.

For a new own-pack look, compare the proposed directions with the **same content and task**. Cover the wordmark
and compare the screens in greyscale. What still distinguishes them? Look at type, composition, density and image
treatment. If only the accent changed, revisit the directions under the brand spec §6. This exercise leaves shared
packs, token budgets and owner approvals intact.

### Walk the task through a failure

- **Start and wait.** Explain constraints before input. Acknowledge the action promptly, prevent duplicate
  submissions and keep the selected items visible while work runs.
- **Recover.** Keep valid work. Say what went wrong and offer the smallest useful fix. For example, "The second
  PDF is password protected. Choose an unlocked copy." Keep the first file selected. For multiple invalid fields,
  focus an error summary with links to the fields and match each message to its inline error.
- **Finish.** Show what changed and where to find the result. Distinguish a completed comparison with zero
  changes from a comparison that could not run.

During §4a review, give a colleague the task without naming the controls. Watch where they start, whether they can
explain the result and how they recover from one likely mistake. Repeat the critical path by keyboard, including
backwards through sticky UI. Keep the focused control and ring in view. In the PR, describe an observed snag and
the fix when relevant. Identify a solo walkthrough as such.

## 5. Which properties converge

Each property has its own pack unless it is listed as converging on Broadsheet (bimisland home): the bim family
(pdfmarkuptool, bimisland, bim-cli, bimpdf-site), the pdf tools (pdfdifftool, pdfflattener, pdffillandsign) and
timeandmaterials. The portfolio list lives in the spec (section H); a pack is published for a second property only when a
second property adopts it. Who writes a new look: one design card per property, when it is next worked on.

## 6. Publishing ui.<domain>

Every property gets `ui.<its domain>`: a static page of its own pack, not a Storybook. Generate it with the kit's
zero-dep `.standards/ui-kit/ui-gen.mjs` (ui-kit 1.1.0), which reads `design/pack.json`, the token files and
`design/DESIGN.md`:

```
node .standards/ui-kit/ui-gen.mjs            # writes dist-ui/{index.html,pack.css,ui.css}
node .standards/ui-kit/ui-gen.mjs . --out build/ui
```

The page shows every `--ui-color-*` role as a swatch with the contrast of each contract pair in every declared theme
(computed by the same `contrast.mjs` function lint rule UK3 uses, so the page cannot show a pass the lint fails), the
type, space, radius, size and shadow tokens, a focus-ring demo and the reduced-motion note, the base elements styled by
the pack's own `base.css`, the extension roles, `## Voice` and `## Look` from `DESIGN.md`, a link to the optional
`"storybook"` URL in `pack.json` (an `https` URL; real Storybook stays only where a component library exists), and a
light/dark toggle when a non-light theme is selected by `[data-theme="..."]`. The layout is identical for every
property; only the pack's values differ. No external font or script is loaded. The one inline script is the toggle. The
generator exits 1 while the pack fails lint (the page is still written, with FAIL rows), so run it after
`node .standards/check.mjs`.

**Deploy recipe: Cloudflare Workers static assets** (the shape of bimisland `apps/ui`). The profile writes none of
these files; the follower adds them in its own PR.

`ui/wrangler.toml`:

```toml
name = "<property>-ui"
compatibility_date = "2025-01-01"

[assets]
directory = "../dist-ui"

# [build] runs before every deploy, dry-run and dev session
[build]
command = "node ../.standards/ui-kit/ui-gen.mjs .. --out dist-ui"
```

- Attach `ui.<domain>` once through the Cloudflare API (a custom domain on the worker), not as a `[[routes]]
  custom_domain` block: that block re-registers on every deploy and needs Zone:Edit, which a CI deploy token lacks.
- `workers_dev = true` serves a preview on `<name>.<account>.workers.dev` until the domain is attached.
- CI runs `wrangler deploy` on pushes to main that touch `design/**` (and the `ui/` folder); a PR runs
  `wrangler deploy --dry-run` so a broken pack fails before merge.
- Check the live page after deploy: fetch `https://ui.<domain>/` and assert it contains the pack name and version.
- A converging property publishes its page from its own `design/` (the vendored Broadsheet plus its spot), so the page
  shows Broadsheet with that property's spot colour. Broadsheet's own page is served from bimisland `apps/ui`.

## 6b. Brand and logo (ui-kit 1.2.0, UK9-UK12)

Brand is a layer on the same pack, not a separate profile. Every property keeps its own brand; the org sets the rules
below and one brand-book shape (RULES.md "Brand"; wiki `projects/spec--brand-standard.md`). `ui-gen.mjs` renders the
property's `brand.html` from the real files, and that page is what the owner reviews.

### Org misuse list (R7), rendered on every brand page

Never: stretch or squash the mark; rotate or tilt it; outline it; add shadows, glows or gradients; place it inside
another shape; use a colour outside the pack tokens; put it on a busy or low-contrast background; redraw or retype it;
set it inside a sentence. A property lists only its own extra don'ts under `## Logo` in DESIGN.md.

### Review rubric (not lintable)

Every new or changed mark, spot colour or name needs libo or pyline's approval on the generated brand page. An Opus
design card proposes two directions (each as `design/brand/` files plus `brand.html`, screenshots in the PR); the owner
picks one; a Sonnet card applies it. Judge it by:

1. Does the mark read at 16px?
2. Does it work in one colour?
3. Is it unique within the category? Search competitors' marks; uniqueness matters more than fame.
4. Is it built from a stated grid or simple shapes?
5. Is it free of look-alikes to a well-known mark?
6. Does it match the property's voice (plain, warm, quiet; the name cased exactly as in `brand.name`)?

Codifying an existing mark (moving files into `design/brand/` and recolouring to token values with no visible change)
needs no review; its PR carries before/after screenshots of the header and favicon. Images use the property's own
screenshots, data and diagrams, never a third party's mark; the og image is 1200x630 with the mark or lockup and the page
title in pack colours. Each property names 1-3 distinctive assets in `brand.assets` and keeps them; changing one needs an
evidence-based reason and an owner decision.

## 6c. Funnel roles and breakpoints (ui-kit 1.3.0, UK13-UK15)

The visual audit (`ui-audit` profile; wiki `projects/spec--funnel-visual-audit.md` D8, D9, AC7) reads two things the
ui-kit defines: the `data-ui-role` names on funnel parts and the pack's breakpoint list. Role list and meanings: RULES.md
"Funnel roles". Breakpoint block, tokens and waivers: RULES.md "Breakpoints". Default list 40/48/64/80rem
(640/768/1024/1280px); the audit adds a screen 1px either side of each breakpoint a site uses.

Review rubric (not lintable):

- The role sits on the element the audit should measure (the CTA role on the button, not on its wrapper); hidden
  duplicates (desktop and mobile copies of an offer) both carry the role and only one is visible at a time.
- The sticky offer bar shows the price and one CTA, nothing else; it does not cover the result's first line at 320x568
  or at 844x390 landscape.
- A pack's own breakpoint values are justified in `DESIGN.md` (`## Look`); a waived width names the third-party
  component that forces it.
- UK13-UK15 are WARN in 1.3.0 and FAIL in 2.0.0: clear the warnings when the property is next worked on.

## 7. Sources

Section 4b draws on [NN/g on visual hierarchy](https://www.nngroup.com/articles/visual-hierarchy-ux-definition/),
[USWDS on typesetting](https://designsystem.digital.gov/design-tokens/typesetting/overview/),
[GOV.UK on error summaries](https://design-system.service.gov.uk/components/error-summary/) and
[WCAG 2.2 focus visibility under overlays](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html).
Keeping the entire focus ring visible goes beyond the AA minimum. The task examples are local design guidance.

First-pass craft adapts the aligned principles in [LLM UI Smells](https://gist.github.com/birep/bb865b2799d3f86d55fde62d7911afbb/3a763f1c06cd710e21c7d5966256ac6ac8809e2c),
approved by libo in Slack thread `1796578627.128619`. Its model-training explanations and blanket aesthetic bans are
not adopted; useful feedback, verified trust facts, accessibility and property-specific identity remain protected.

WCAG 2.2 (1.4.1, 1.4.3, 1.4.11, 2.3.3, 2.4.7, 2.4.13, 2.5.5, 2.5.8); Broadsheet design decisions D2-D7; naming shapes follow
Carbon (`text-secondary`, `background-hover`), Polaris (`bg-surface-secondary-hover`) and SLDS 2 (`on-surface-2`); DTCG name
rule for the character set.
