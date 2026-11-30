# ui-audit rules (vendored from HelloHowAreYouHaveANiceDay/standards; do not edit)

Funnel visual audit across screen sizes (spec: wiki `projects/spec--funnel-visual-audit.md`, D1-D9). One runner,
`audit.mjs`, walks a site's conversion funnel (landing, result, offer, checkout panel, thanks/download) with Playwright
at a fixed list of screen sizes, computes layout and money-path checks per step x size (no pixel baselines), and
writes `results.json`, outlined PNG screenshots and a contact sheet (HTML + PDF). The follower owns
`design/audit.json`; the profile writes only `.standards/ui-audit/`.

**Not a CI gate.** It needs a browser and the network, so `check.json` registers no command and
`node .standards/check.mjs` never runs it. Run it by hand or from a host job:

```sh
npm i -D -E playwright && npx playwright install chromium   # once, in the follower (the kit ships no deps)
node .standards/ui-audit/audit.mjs --config design/audit.json [--base live|preview|<url>] [--out <dir>] [--sweep]
     [--strict] [--steps a,b] [--viewports 320x568,393x659] [--from <dir>] [--headed]
```

- Playwright is imported from the follower's `node_modules` (`playwright`, else `@playwright/test`; `--from <dir>`
  if it lives elsewhere). A missing install exits 2 with the install line. `axe-core`, when resolvable, adds C5.
- `--base` defaults to `preview` when configured, else `live`. `--out` defaults to `audit-out/<UTC stamp>/`
  (add `audit-out/` to `.gitignore`).
- Exit codes: `0` report-only (spec D7, first round on every site that takes payments); `1` only with `--strict` and
  a money-path failure (M1-M5, R1); `2` run error (bad config, no Playwright, run aborted, or the page reported itself
  hidden during a timing check, which makes the timings meaningless).
- stdout: at most 15 lines, ready to paste into Slack. Progress goes to stderr.

## Checks (per step x screen size)

Parts are found by `data-ui-role` (ui-kit 1.3.0, spec D9): `result`, `offer`, `offer-cta`, `price`, `sticky-offer`,
`checkout-panel`, `checkout-heading`, `checkout-total`, `payment-frame`, `delivery-list`. A check whose parts are not
on the step reports `skip`; a role listed in the step's `requires` that is missing or hidden fails R1 (AC5): the
runner never guesses an element. Thresholds are budgets (below) and are starting points tagged with their evidence.

| Check | Level | Fails when | Evidence |
|---|---|---|---|
| C1 | FAIL | `documentElement.scrollWidth > clientWidth + overflowPx`, or any element (not `position:fixed`, not inside a clipping/scrolling ancestor) extends past the left or right viewport edge; this also catches overflow hidden by `overflow-x:hidden` on html/body. Offenders listed worst first | WCAG 1.4.10 Reflow at 320 px; rubric #10; tooling 1.14 (CSS-Tricks, Oubari) |
| C2 | WARN | two non-nested visible text or interactive boxes (block-level, not absolute/fixed/sticky) overlap by more than `overlapPx` in both axes | ReDeCheck element collision (16 of 26 real pages had layout failures, ISSTA 2017); tooling 1.10 |
| C3 | WARN | a text/interactive/role element extends more than `overlapPx` outside its nearest `overflow:hidden/clip` container, or a text element with `overflow:hidden` clips its own text (`scrollWidth > clientWidth`) | ReDeCheck element protrusion; tooling 3 hint 7 (text clipping) |
| C4 | FAIL | a visible target (`a[href]`, `button`, `input`, `select`, `textarea`, `summary`, ARIA button/link/checkbox/radio/tab/menuitem/switch) has `min(width, height)` under the pack's `--ui-size-touch-min` (read from `:root`, default 44); an inline text link inside `p li dd td th blockquote figcaption` text needs 24, measured by its line box (line-height); `offer-cta` and `sticky-offer` never get the inline exemption; a checkbox/radio is measured by its label | spec D5; WCAG 2.5.5 / 2.5.8; Apple 44 pt; rubric #2, #8 |
| C5 | FAIL | (only when `axe-core` resolves from the follower) axe-core `target-size` reports a violation; the rule is off by default in axe and is enabled explicitly | WCAG 2.2 SC 2.5.8; tooling 1.11 |
| C6 | WARN | a `sticky-offer` on screen (not covered) is taller than `stickyMaxFraction` (15%) of the visible height, or is still shown while `checkout-panel` is open | rubric #5 (GrowthRock drawer test, NN/g; evidence weak) |
| C7 | FAIL | CLS over the step (largest session window: shifts < 1 s apart, window <= 5 s, input-driven shifts excluded; observer injected before navigation) > `cls` (0.1); FAIL also when the page reported itself hidden | web.dev CLS thresholds; rubric #11 |
| C8 | FAIL | on mobile sizes, a long task > `longTaskMs` (50) within `longTaskWindowMs` (1000) after a timed click (any `click` on `offer-cta`, or `"timing": true`), CPU throttled `cpuRate` (4x) via CDP; FAIL also when the page was hidden before or after the tap | web.dev long tasks / INP; rubric #12 |
| M1 | FAIL | width <= `phoneMaxWidth` (430, device width): `offer` top is more than `offerReachScreens` (1) visible heights below the `result` bottom; wider: `offer` does not start inside the viewport shown when the step settles | NN/g screen 1-2 attention (57%/74%), fold studies; rubric #1 |
| M2 | FAIL | an uncovered `offer-cta` or `sticky-offer` has no `$` amount in its text, no `price` descendant with an amount, and no priced element (`price` role or own text with `$<digit>`) within one line (its line-height, min 16 px) | Baymard: unexpected costs 40%, total not visible 12%; rubric #3 |
| M3 | FAIL | the first `$` amount (or the amount in a `price` descendant) differs between rendered `offer-cta`, `sticky-offer`, `checkout-heading` and `checkout-total` on the step ($9 equals $9.00) | Baymard competing CTAs; rubric #4 |
| M4 | FAIL | `checkout-panel` is open and `checkout-heading` (and `checkout-total` when present) does not start above `payment-frame`, or the heading is not fully inside the viewport, or the heading/frame is missing | Baymard: total before card data (33% of mobile sites fail); rubric #6 |
| M5 | FAIL | `payment-frame` is wider than its parent's content box, crosses the viewport edge, or `checkout-panel` scrolls sideways (`scrollWidth > clientWidth`) | Stripe embedded checkout guidance; WCAG 1.4.10; rubric #7 |
| R1 | FAIL | a role in the step's `requires` is missing from the DOM or present but not rendered | spec AC5 |
| E1 | FAIL | a step's actions, collection or screenshots failed (timeout, missing target); later steps still run | spec AC1 |

Severity: money path (M1-M5, R1), overflow, tap, CLS and long task are FAIL; C2, C3, C6 are WARN. Report-only until
spec D7's gate flip: the money-path checks then block merges that touch offer or checkout UI (`--strict`).

Evidence pages (working wiki): `sources/source--visual-audit-tooling-2026-11.md` (tooling and code hints),
`sources/source--visual-audit-cro-rubric-2026-11.md` (section 2, the 13-check rubric and thresholds),
`sources/source--visual-audit-viewports-design-systems-2026-11.md` (screen list).

## How a run works (AC6)

- A **new browser context per screen size**; emulation (viewport, screen, `isMobile`, `hasTouch`, DPR, user agent,
  `reducedMotion: reduce`) is set when the context is created, before any navigation. The funnel is walked in order
  in that context; a step's state carries over to the next step.
- The tab is brought to the front and kept visible; `document.visibilityState` is read at every step end and around
  every timed tap. Hidden = C7/C8 fail and the run exits 2.
- An init script (before any page script) observes `layout-shift` and `longtask` and freezes animations and
  transitions; each step waits for `load`, its `ready` target, `document.fonts.ready` and two frames, then
  `settleMs`.
- Per step x size: checks run on the settled page, failing elements are drawn as red boxes labelled with the check id
  (amber for WARN), then a first-screen and a full-page PNG are taken (`scale: css`, masks applied), and the boxes are
  removed.
- `--sweep`: for each step with `"sweep": true`, walk the funnel to it once, then resize from `sweepFrom` (320) to
  `sweepTo` (1440) every `sweepStep` (8) px and run C1-C3 only (AC9). Output: `results.json` `sweep[]` and failing
  width ranges in the summary; no screenshots or contact sheet.

## The audit never pays (D3, AC2)

- No action can target anything inside the payment iframe; it is measured as a box and masked in screenshots.
- Requests to Stripe `.../confirm` and `.../pay` endpoints are aborted in every context (`blocked_payment_calls`).
- Every response from `checkout.api` (default `/api/checkout`) is scanned for `cs_live_...`/`cs_test_...` ids;
  they are listed in `results.json` `sessions_to_expire` and in the summary. The runner holds **no Stripe key**.
  Expire them at once (`POST /v1/checkout/sessions/{id}/expire` with the operator's restricted key), or set
  `checkout.expireCommand`, an argv the runner calls per id with `{id}` substituted (it reads its own key from the
  operator's environment); ids it expired move to `sessions_expired`.
- A checkout step against `live` (or a URL) refuses to start unless `"checkout": {"expireSessions": true}` says the
  operator accepts that duty. Prefer `--base preview` with the Stripe test key.

## design/audit.json (follower-owned; template `.standards/ui-audit/templates/audit.json`)

```json
{
  "$schema": "ui-audit/1",
  "site": "example.com",
  "bases": { "live": "https://example.com", "preview": "https://preview.example.com" },
  "viewports": null,
  "breakpoints": ["40rem", "48rem", "64rem", "80rem"],
  "breakpointHeight": 659,
  "landscape": { "width": 844, "height": 390 },
  "masks": [{ "role": "payment-frame" }, { "selector": ".map" }],
  "checkout": { "api": "/api/checkout", "expireSessions": true, "expireCommand": ["node", "scripts/expire.mjs", "{id}"] },
  "budgets": { "cls": 0.1 },
  "steps": [
    { "id": "landing", "name": "Landing", "url": "/", "sweep": true },
    { "id": "result", "actions": [{ "fill": { "label": "Address", "text": "1 Main St" } }, { "press": { "label": "Address", "key": "Enter" } }], "ready": { "role": "result" }, "requires": ["result"] },
    { "id": "checkout", "checkout": true, "actions": [{ "click": { "role": "offer-cta" } }, { "waitFor": { "role": "payment-frame" } }], "requires": ["checkout-panel", "checkout-heading", "payment-frame"] }
  ]
}
```

| Key | Type | Default | Meaning |
|---|---|---|---|
| `bases` | `{live?, preview?}` http(s) URLs | required (one) | `--base live\|preview` picks one; `--base <url>` overrides |
| `viewports` | array of `{width, height, name?, mobile?, hasTouch?, deviceScaleFactor?, userAgent?}` or null | D6 list | `mobile: true` = isMobile + hasTouch + DPR 3 + iPhone UA (`userAgent: "android"` / `"iphone"` / a string) |
| `breakpoints` | widths, px number or `"Nrem"` (16 px) | `[]` | each adds `bp-1` and `bp` at `breakpointHeight`; mobile when <= `phoneMaxWidth` |
| `breakpointHeight` | length | 659 | phone visible height used for breakpoint probes |
| `landscape` | `{width, height}` or `false` | 844x390 mobile | added only for steps with `"checkout": true` |
| `masks` | selector strings, `{role}` or `{selector}` | `[{role: payment-frame}]` | painted over in screenshots; steps add their own `masks` |
| `checkout.api` | path or paths | `/api/checkout` | responses scanned for Checkout Session ids |
| `checkout.expireSessions` | bool | false | must be true for checkout steps against live |
| `checkout.expireCommand` | argv with `{id}` | none | optional operator hook that expires each session |
| `budgets` | numbers | see below | `touchMin` (null = pack token, else `touchMinFallback` 44), `inlineLinkMin` 24, `overflowPx` 1, `overlapPx` 2, `offerReachScreens` 1, `phoneMaxWidth` 430, `stickyMaxFraction` 0.15, `cls` 0.1, `longTaskMs` 50, `longTaskWindowMs` 1000, `cpuRate` 4, `settleMs` 300, `actionTimeoutMs` 15000, `navTimeoutMs` 45000, `sweepFrom` 320, `sweepTo` 1440, `sweepStep` 8 |
| `steps[]` | ordered | required | `id` (lowercase-dash, unique), `name`, `url?` (first step needs one), `actions[]`, `ready?` (target), `requires[]` (roles), `checkout?`, `sweep?`, `masks?` |

Actions (one key each; a target is one of `role` (a `data-ui-role` name), `selector` (CSS), `text`, `label`,
`placeholder`, `ariaRole` + `name`; optional `nth`, `exact`):

| Action | Shape | Does |
|---|---|---|
| `goto` | `"/path"` or URL | navigate (relative to the base) |
| `fill` | `{<target>, text}` | type into an input |
| `press` | `{<target>, key}` | press a key in an element |
| `click` | `{<target>, timing?}` | click the first visible match; `offer-cta` clicks are timed (C8) on mobile sizes |
| `waitFor` | `{<target>, timeout?, state?}` | wait until visible (or `state`) |
| `wait` | ms | fixed wait |
| `scroll` | `{<target>}` or `{to: "top"\|"bottom"\|y}` | scroll an element into view or the page |
| `mockRoute` | `{urlIncludes, json \| body, status?}` | answer matching requests locally (e.g. a simulated paid order for the thanks/delivery step); stays for the rest of the size's walk |
| `cpu` | `{rate}` | CDP CPU throttle for the following steps |

Elements inside `[data-ui-audit-ignore]` (or `[data-audit-ignore]`) are skipped by every check.

## results.json

`{ tool, tool_version, site, mode, strict, base, started, finished, playwright, axe, budgets, viewports[], steps[],
runs[], errors[], sessions_to_expire[], sessions_expired[], blocked_payment_calls, hidden_during_timing, totals,
contact_sheet }`; each run is `{ step, viewport, width, height, url, touchMin, screenshots: {first, full}, checks[] }`
and each check `{ id, name, status: pass|fail|warn|skip, severity, measured, threshold, message, elements[] }` with
elements `{ selector, text, rect: {x, y, w, h} (document px), fixed }` (AC3).

## Limits

- Chromium emulation only; real iOS Safari toolbars, keyboard and panel dismissal need a human pass per round.
- Geometry checks read the settled DOM at one moment; a sticky bar or panel that animates later is not seen.
- M3 compares amounts within one step; a price that legitimately changes between steps (more addresses) is not
  flagged, and a different price on a later step is not compared to an earlier one.
- Pixel baselines (AC8) are not part of 1.0.0.
