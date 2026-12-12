# Logging standard (ops/error logging)

Applies to every property's server code: Cloudflare Workers through the `logging` profile
(`.standards/logging/lint.mjs`, rules L1-L4, and the `log.mjs` shim; see its RULES.md), Firebase Functions through
`firebase-functions/logger`, and CLIs, Go and Rust services as review rubric only. Approved design: wiki
`projects/spec--logging-standard.md` (logging@1.0.0, approved 2026-12-10). Scope is ops/error logging; product
analytics (GA4, PostHog, AE lookup points) and bim-cli telemetry are out of scope here.

Why: the 2026-11-17 audit found no Worker with Workers Logs on, so every `console.error` was lost unless someone ran
`wrangler tail` at that moment. Errors were swallowed (AE writes over 20 blobs failed silently; the telemetry Worker
answered 204 when D1 failed), no Worker server path carried a request id, and no upstream call recorded its status or
latency.

## 1. Event shape

One flat JSON object per line. Key names follow Google Cloud's structured-logging special fields and map 1:1 to the
OpenTelemetry log data model (section 4). The platform stamps the time, so there is no `ts` key.

```json
{"severity":"ERROR","message":"checkout failed","event":"stripe.checkout.failed","service":"cmfz","request_id":"8f1c2d3e4a5b6c7d-IAD","cause":"upstream_error","upstream":"api.stripe.com","status":502,"dur_ms":840}
```

`severity`, `message`, `event` and `service` are always present; `request_id` on request paths; `cause` on every
WARNING and ERROR; `error` (`{type}`) when there is an exception; `upstream`, `status`, `dur_ms` on
upstream calls. Any other key is free, but it carries shapes, not values: ids, counts, codes, enums.

**Privacy decision: no exception messages or stacks.** The approved spec lists `error` as `{type, message, stack}`.
logging@1.0.0 deliberately narrows it to `{type}` under the privacy rules: an `Error.message` is free text that routinely
carries the address, email or token the code was handling, and key-name redaction cannot see inside it. `Error.stack`
repeats the message, and once V8 has cached it a later message change (common when libraries add context) leaves the
old text in the stack where no text filter can reliably tell it from frame lines. So the shim logs only a sanitized
`type` (a class-like name ending in `Error` or `Exception`, else `Error`). Put the
diagnosis in `event` and `cause`; if a specific safe detail is needed, log it as an explicit shaped field. Core strings
(`event`, `service`, `request_id`) are held to `[A-Za-z0-9_.:-]{1,128}`, and `upstream` is a credential-free hostname.

## 2. Review rubric

**Event names.** `<area>.<object>.<outcome>`, lower case, dotted, stable: `stripe.checkout.failed`,
`telemetry.write_failed`, `upstream.call`, `request.failed`. One literal name per thing that happened; the variant goes
in a field (`{ tool: 'flood' }`), never into the name. Renaming an event breaks saved queries and the error audit, so
treat a rename like an API change.

**Severity.** ERROR: the request or job failed, or data was lost. WARNING: degraded but handled (a retried upstream,
a fallback served). INFO: a state change someone will want during an incident (sparingly; Workers Logs has a daily
event cap). DEBUG only in local dev.

**`cause`.** Pick the first that fits:

| cause | Use when |
|---|---|
| `upstream_timeout` | a dependency did not answer in time |
| `upstream_error` | a dependency answered with a non-2xx or broke the connection |
| `auth_expired` | a credential we hold was refused (401/403 from a dependency, expired token) |
| `quota` | a rate limit, plan cap or size limit was hit (429, AE blob cap, D1 read cap) |
| `bad_input` | the caller sent something we reject; not our bug, usually WARNING |
| `bug` | anything else: our code is wrong. The default when unsure |

**`message`.** Short, constant text a human reads in a list: "checkout failed", not "checkout failed for 12 Main St".
No interpolation; data goes in fields.

**What never to log.** Secrets and key material (tokens, cookies, `Authorization` headers, passwords, API keys; the
Stripe `rk_` prefix is allowed with a `standards: log-ok -- <reason>` marker), street addresses, emails, phone numbers,
request or response bodies, query strings, free text a visitor typed. The shim redacts secret- and person-named keys,
strips URL userinfo/query/fragment and never logs exception messages, as a backstop; the code is the control.
Redaction is by key name only: free text, bodies and relative URLs passed under any other key (or in `message`) are
**not** made private by it. Pseudonymous ids needed for incident work
(owner uids, visit ids) may stay; a new identifier class needs an owner decision.

**Swallowed errors.** A `catch` either rethrows, returns an explicit error response, or logs with a `cause`. A catch
that drops the error (L4) is the bug class behind the cmfz AE and telemetry-Worker incidents.

**Upstream calls.** Every external fetch on a server path goes through `upstream(log, host, fn)`, so status and latency
are queryable. The host goes in `upstream`; the URL, its path parameters and its query never do.

## 3. Sinks and settings

- **Workers:** in every wrangler file with `main`:

  ```toml
  [observability]
  enabled = true
  head_sampling_rate = 1

  [observability.logs]
  invocation_logs = false
  ```

  Invocation logs stay off fleet-wide because Cloudflare's per-request record holds `<Method> <URL>`, and property URLs
  carry addresses. Errors come from the shim's `withLogging` wrapper instead, which logs the path without the query.
  `head_sampling_rate` stays 1 and explicit: sampling drops whole requests, errors included, and an explicit value
  makes any lowering a visible diff. Free plan: 200k events/day, 3-day retention (treated as account-wide until
  verified).
- **Firebase Functions:** `firebase-functions/logger` writes structured entries to Cloud Logging's `_Default` bucket
  (30 days). No shim under `functions/`.
- **Paid export or retention:** deferred behind the `.standards.json` opt-in `"logging": { "export": "deferred" }`.

## 4. OpenTelemetry and GCP name mapping

OTel verdict: use the schema now, export later behind the opt-in. No OTel SDK in app code (the JS logs SDK is still
Development); Cloudflare's own OTLP export needs no code when a backend is wanted.

| Our key | OTel log data model | GCP Cloud Logging |
|---|---|---|
| `severity` | `SeverityText` | `severity` |
| `message` | `Body` | `message` (shown as the summary line) |
| `event` | attribute `event.name` | `jsonPayload.event` |
| `service` | resource `service.name` | `jsonPayload.service` (Functions also carry `resource.labels.function_name`) |
| `request_id` | `TraceId` | `logging.googleapis.com/trace` / `trace` |
| `cause` | attribute `error.type` | `jsonPayload.cause` |
| `error.type` (no message or stack, by design) | `exception.type` | `jsonPayload.error.*` |
| `upstream` | `server.address` | `jsonPayload.upstream` |
| `status` | `http.response.status_code` | `jsonPayload.status` |
| `dur_ms` | attribute (duration, ms) | `jsonPayload.dur_ms` |
| (platform time) | `Timestamp` | `timestamp` |

Revisit the export decision when: a paying property needs more than the free retention; an incident needed a trace
across two services that `request_id` could not join; the JS logs SDK reaches Stable; or Cloudflare's observability
pricing makes free Workers Logs unusable at our volume.

## 5. Per-runtime notes

- **Cloudflare Workers (TS/JS):** wrap the module export in `withLogging(service, { fetch, scheduled })`; the handler
  gets the request logger as its last argument. Route external fetches through `upstream()`. Use `log.child({ ... })`
  for fields shared by a code path. The lint scans files reachable from `main` by relative imports.
- **Firebase Functions (Node):** keep `firebase-functions/logger`: `logger.error('checkout failed', { event:
  'stripe.checkout.failed', cause: 'upstream_error' })`. Same keys, written into `jsonPayload`. The lint warns on bare
  `console.*` under `functions/src/`.
- **Node and Python CLIs, Hermes cron scripts:** rubric only in 1.0. When a CLI writes structured lines, use the
  section 1 names (`severity`, `event`, `cause`); stderr plus exit code stays the error contract.
- **Go (bim-cli):** the op log keeps its shape; in review, map its level, operation and error fields onto `severity`,
  `event` and `cause`. No lint.
- **Rust (factory, agent-at-home):** the existing `events` and `audit` stores already exceed this standard; map their
  columns (kind/level, task or request/trace ids, error) onto the section 4 names in review. OTel Rust logs are Stable,
  so an SDK is possible later; not in 1.0.

## 6. Incident runbook

1. **Find the failure.**
   - Workers: Cloudflare dashboard, the Worker's Observability / Logs view (Workers Logs). Filter `severity = ERROR`,
     then group by `event` and `cause`. Retention is 3 days on the free plan, so look early. For a live repro,
     `wrangler tail <worker> --format json`.
   - Firebase: Cloud Logging Logs Explorer, or
     `gcloud logging read 'severity>=ERROR AND jsonPayload.event="stripe.checkout.failed"' --freshness=1d`.
2. **Follow one request.** On Workers `request_id` is the `cf-ray` value: it is on the response header and on
   Cloudflare error pages a visitor can screenshot. Query `request_id = <ray>` to get every line of that request,
   including `upstream.call` lines with `status` and `dur_ms`. On GCP query the trace id
   (`trace="projects/<project>/traces/<id>"`).
3. **Classify by `cause`.** `upstream_*`: check the dependency's status page and `upstream.call` latency; `auth_expired`:
   rotate the credential (for Stripe see `docs/stripe.md` section 7); `quota`: find the cap (AE blobs, D1 reads, Workers
   Logs events); `bad_input`: usually no action; `bug`: open an issue with the `event`, `request_id` and `error.type`; reproduce locally for the stack.
4. **If personal data or a secret reached the logs:** stop the leak first (fix the log call and deploy), then rotate
   any exposed secret, then note the window. Workers Logs ages out in 3 days and Cloud Logging in 30; deleting earlier
   needs the owner. Record it in the property's incident notes.
5. **After the fix:** add or adjust the event so the next occurrence is one query away, not a timing guess.

Alerting: properties never call Slack. A read-only daily audit, scheduled by the coordinator, reads the platforms'
error counts by `event` and `cause` per property and stays silent when nothing is new (built outside this profile).

## 7. Adoption

```sh
# repo already a follower: add "logging": "1.0.0" to .standards.json "profiles", then
node <kit>/sync.mjs sync
# new follower:
node <kit>/sync.mjs init base@1.0.1 logging@1.0.0
node .standards/check.mjs
```

Fix every L1 finding (FAIL). Move Worker server logging to the shim (`withLogging` on the entry handlers, `upstream()`
on external fetches). Fix L2-L4 findings or mark them with a reasoned `standards: log-ok -- <reason>`; they become FAIL
in 1.1.0.

## Sources

- CF Workers Logs (config, invocation logs, pricing): https://developers.cloudflare.com/workers/observability/logs/workers-logs/
- CF OpenTelemetry export: https://developers.cloudflare.com/workers/observability/exporting-opentelemetry-data/
- GCP structured logging special fields: https://docs.cloud.google.com/logging/docs/structured-logging
- OpenTelemetry status: https://opentelemetry.io/status/
- OWASP Logging Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html
