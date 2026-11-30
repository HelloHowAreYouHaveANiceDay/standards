# analytics-web

Tier-1 user-side analytics (GA4, with GSC and Bing WMT beside it) for every web property (spec: wiki
`projects/spec--analytics-standard.md`). One follower-owned `analytics.plan.json`; `lint.mjs` rules A1-A8; a zero-dep
`track.mjs` sink (host gate, Consent Mode v2 defaults, URL allowlist). Pairs with base.

## 1.1.0

- Test and internal traffic (standard `docs/analytics.md` section 11, rules T1-T5; spec `projects/spec--analytics-standard.md`).
  `track.mjs` adds `trafficType()` (`everbeach-test/` UA token -> `test`; `?eb_internal=1` / `=0` sets or clears
  localStorage `eb_traffic=internal`), `trafficHeaders()` (`x-eb-traffic` for first-party fetches) and
  `requestTraffic(headers)` (Worker side: `{ traffic, ua_class }`, `x-eb-ua-class` honoured only on test traffic).
  `initAnalytics` / `initSnippet` add `traffic_type: 'internal'` to the GA4 config for staff browsers and set
  `ga-disable-<id>` for harness browsers (dataLayer still fills); at tier 2 PostHog events carry `traffic_type`.
  Unflagged visitors get byte-identical GA4 calls.
- New WARN rules: A10 (a test harness sends a real bot User-Agent), A11 (Playwright config / smoke script lacks the
  `everbeach-test/` token or `x-eb-traffic`), A12 (`visitId()` without `trafficHeaders()`; a raw `gtag('config')` without
  `traffic_type`). Minor: off-by-default WARN rules, nothing newly fails. A9 stays reserved for the spec's planned geo-param rule.
- Versioning note: 1.0.0 said A2-A8 flip to FAIL "in 1.1.0". Under the kit's semver a WARN -> FAIL flip lets unchanged
  code newly fail, so it is a major. The flip (now A2-A8 and A10-A12) moves to 2.0.0, and this minor takes 1.1.0.

## 1.0.1

- A4 key list extended for user/location dimensions: adds `street unit parcel latitude longitude zip postal_code city`
  (spec `projects/spec--analytics-standard.md`, "User dimensions and physical-location granularity"). Exact-key match, so
  coarse `target_state`, `target_relation`, `target_distance` stay allowed. Still WARN.

## 1.0.0

- First release. A1 (plan missing or invalid) fails; A2-A8 warn (one gtag tag, events in the plan, no PII params, host
  gate, consent default + `redactUrl`, no PostHog at tier 1, UTM shape) and flip to FAIL in 1.1.0 once followers are clean.
- `track.mjs`: `initAnalytics`, `track`, `redactUrl`, `inConsentRegion`, `visitId`, `initSnippet`; no PostHog call at tier 1.
