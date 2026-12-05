# analytics-web rules (vendored from HelloHowAreYouHaveANiceDay/standards; do not edit)

Tier-1 user-side analytics (GA4 with GSC and Bing WMT beside it) for every web property. The repo owns one
`analytics.plan.json`; `lint.mjs` checks the code against it and `track.mjs` is the one sink every page calls.
Gate: `node .standards/analytics-web/lint.mjs`, run by `node .standards/check.mjs`; offline, no credentials, never
prints a param value, URL or UTM value (only the file and line).

| Rule | 1.0.0 | Fails when | Source |
|---|---|---|---|
| A1 | FAIL | `analytics.plan.json` is missing or invalid: bad schema/tier, no hosts, bad GA4 id, event names off `^[a-z][a-z0-9_]{1,39}$`, unknown stage or sink, not exactly one `activate`, a param name off snake_case or more than 25 params, `posthog` set at tier 1 | this spec |
| A2 | WARN | more than one `gtag/js` load or `gtag('config')` in a file, or `.ts/.js/.mjs` code injecting `gtag/js` | double-tag trap |
| A3 | WARN | a literal event name not in the plan, or a computed first argument to `track()` / `gtag('event')` / a plan `wrappers` function outside a wrapper's own body | OTel events |
| A4 | WARN | a param key named `address email phone name lat lng lon q query ip street unit parcel latitude longitude zip postal_code city` (exact key match, in code or in the plan; coarse derived keys such as `target_state`, `target_relation`, `target_distance` are allowed) | GA4 PII policy; spec `projects/spec--analytics-standard.md` "User dimensions and physical-location granularity" |
| A5 | WARN | `gtag('config')` with no host gate before it (`initAnalytics` counts as one) | dev-traffic audit |
| A6 | WARN | no consent default before `gtag('config')`, or its `page_location` does not go through `redactUrl` | Consent Mode v2 |
| A7 | WARN | PostHog is loaded while the plan says `tier: 1` | ladder |
| A8 | WARN | a link carrying `utm_*` with uppercase, or `utm_medium` outside `social video email referral community partner` (also scans `.md .mdx`) | UTM best practices |

Scans tracked `.html .astro .njk .ts .tsx .js .mjs .vue` (A8 also `.md .mdx`), skipping vendored and build dirs; A2-A7
skip test files. WARN does not fail the gate; A2-A8 flip to FAIL in 1.1.0 once the followers are clean.

Suppress one finding with `standards: analytics-ok -- <reason>` on its line or the line above (a reason is required).

## Files

- `analytics.plan.json` (repo root, yours): shape in `plan.schema.json`. `events` are the only names code may send;
  `wrappers` lists your own forwarding functions (callers are checked, not their bodies); `hosts` lists every
  production hostname.
- `track.mjs` + `track.d.ts` (vendored): `initAnalytics(plan)` inline before the gtag script (host gate, Consent Mode v2
  defaults, no Google signals, one `config` with a redacted `page_location`), `track(name, params)`, `redactUrl()`,
  `inConsentRegion()`, `visitId()`, `initSnippet(plan)` for static sites. Tier 1 makes no PostHog call.

## Manual privacy and consent decisions

Read this section before adding events, params, geo dimensions or changing consent behavior. Offline patterns do not approve a data collection decision.

- No personal data in event params, URLs, page titles or user properties: no address, email, phone, name, coordinates, IP, free text or typed input. Use `redactUrl` (origin + path + plan `url_params` allowlist; drop fragments); the code allowlist is the control, GA4 redaction only a backstop.

| Dimension | Third party (GA4/PostHog) | First party (AE/D1) | Never stored |
|---|---|---|---|
| Searcher location | nothing sent; GA4 derives country/region/city itself | `cf.country`, `cf.regionCode`, `cf.metroCode` | IP, `cf.city` + `cf.postalCode` together, lat/lng |
| Search target | `target_state` | state, `county_fips`, ZIP5, city | street/house number, unit, parcel id, lat/lng, ZIP+4, typed input |
| Searcher vs target | `target_relation`: `same_metro`, `same_state`, `other_state`, `other_country`, `unknown`; `target_distance`: `lt_25mi`, `25_100mi`, `100_500mi`, `gt_500mi`, `unknown` | same two values | coordinates used to compute them |
| Behavior | event, stage, `input_method`, outcome enums, landing path, channel/UTM | plus `visit_id`, `client_kind` | free text, request bodies |

A new geo dimension must fit a row; a finer value needs an owner decision. Compute relation/distance in the Worker, in memory, per request; use coordinates only for that computation and discard them.

No consent banner. The consent region is EU/EEA/UK/CH by browser time zone, using the single `inConsentRegion()` definition. Google signals stay off everywhere; all `ad_*` storage, user data and personalization are denied everywhere.

| Visitor | GA4 analytics_storage | PostHog (tier 2) | visit_id |
|---|---|---|---|
| Outside region | granted | person id allowed | per tab |
| Inside region | denied (cookieless pings) | no person id, no replay; `persistence: 'memory'` | in memory only |

Storing anything on the device of a consent-region visitor needs a banner first. Add events/dimensions to the plan and send literal names via `track()` or a plan wrapper. After merge, the coordinator registers GA4 key events/custom dims: admin writes are never in a PR. Live audit is separate from lint (G1/G2 must pass; G3 after production firing); workers return the needed registration/audit notes, not admin mutations or credentials.
