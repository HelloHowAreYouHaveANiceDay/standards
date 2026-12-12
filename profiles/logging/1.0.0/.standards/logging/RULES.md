# logging rules (vendored from HelloHowAreYouHaveANiceDay/standards; do not edit)

Read before adding or changing a log line, a Worker entry handler, an upstream call or a wrangler file.

Ops/error logging for every property (spec: wiki `projects/spec--logging-standard.md`, logging@1.0.0; standard and
review rubric: the kit's `docs/logging.md`). Platform-native sinks only: Workers Logs on Cloudflare, Cloud Logging on
Firebase. Gate: `node .standards/logging/lint.mjs`, run by `node .standards/check.mjs`; offline, no credentials,
zero dependencies. Output is fixed wording plus `file:line` only: never a matched value, an env name or other input text.

| Rule | 1.0.0 | Fails when | Source |
|---|---|---|---|
| L1 | FAIL | a Worker config in a wrangler file (`wrangler.toml`, `wrangler.json`, `wrangler.jsonc`) lacks `observability.enabled = true`, an explicit numeric `observability.head_sampling_rate`, or `observability.logs.invocation_logs = false`. Every effective config is checked: the top level when it has `main`, and each `[env.<name>]` with its own or an inherited `main` (its own `observability` override, else the inherited top-level block). A wrangler file that does not parse fails, including invalid TOML numbers (e.g. leading zeros) or string escapes and prototype-named keys (`__proto__`, `constructor`, `prototype`); settings count only as own keys | CF Workers Logs; cmfz address decision |
| L2 | WARN | bare `console.*` in Worker server code (tracked files reachable from a wrangler `main` through relative imports, or under `functions/src/` for Firebase) | OWASP Logging Cheat Sheet: consistent logging |
| L3 | WARN | a log call (`console.*`, `log.*`, `logger.*`, any `<name>.info/warn/error/debug/trace/log(...)`) passes a key or identifier named `token`, `secret`, `password`, `authorization`, `cookie`, `apiKey`, `email` or `address` (any case) | OWASP: never log secrets |
| L4 | WARN | an empty `catch {}`, or a catch holding only a comment, in server code | cmfz AE + telemetry-worker incidents |

Asset-only wrangler files (no `main` at the top level or in any env) are exempt from L1; env entry points count for
L2. Test files and vendored/build dirs are skipped. WARN does
not fail the gate; L2-L4 become FAIL in 1.1.0 once the followers are clean.

Suppress one L2-L4 finding with `standards: log-ok -- <reason>` on its line or the line above (a reason is required),
for example the allowed Stripe `rk_` key prefix. L1 has no marker: invocation logs stay off fleet-wide.

## Event shape

One flat JSON object per line, GCP key names, mapped to OpenTelemetry. The platforms stamp the time (no `ts`).

| Key | Required | Meaning |
|---|---|---|
| `severity` | yes | `INFO`, `WARNING`, `ERROR` (DEBUG only in local dev) |
| `message` | yes | short human text with no data interpolated |
| `event` | yes | stable dotted name, e.g. `stripe.checkout.failed` |
| `service` | yes | Worker / function codebase name |
| `request_id` | on request paths | `cf-ray` on Workers; the trace id from `X-Cloud-Trace-Context` on GCP |
| `cause` | on WARNING and ERROR | `upstream_timeout`, `upstream_error`, `auth_expired`, `quota`, `bad_input` or `bug` |
| `error` | with an exception | `{type}`: a sanitized Error name (default `Error`) only, never the message or stack |
| `upstream`, `status`, `dur_ms` | on upstream calls | host, HTTP status, latency |
| anything else | free | shapes, not values: ids, counts, codes |

## Files

- `log.mjs` + `log.d.ts` (Workers; import from Worker server code):
  - `logger({ service, request_id })` returns `info | warn | error(event, message, fields)` and `child(fields)`.
    INFO goes to `console.log`, WARNING and ERROR to `console.error`, one `JSON.stringify` line each.
  - `withLogging(service, { fetch, scheduled })` wraps the module Worker export. `request_id` comes from `cf-ray`; the
    handler gets the request logger as an extra last argument. A throw or a 5xx logs `request.failed` with the method
    and `url.pathname` only (never the query string), then the throw is rethrown and the response returned unchanged.
    A thrown error's `cause` is used when it is one of the six values, else `bug`.
  - `upstream(log, host, fn, timeoutMs = 10000)` calls `fn(signal)` (a fetch returning a Response), times it and logs
    `upstream.call`: INFO on 2xx; WARNING otherwise with `cause` (`auth_expired` for 401/403, `quota` for 429,
    `upstream_error` for other statuses and failures, `upstream_timeout` on the timeout). Errors are rethrown.
  - Redaction by key name, at any depth: `authorization`, `cookie`, `password`, `apiKey`, `api_key`, `email`, `phone`,
    `address` (any case) and any key ending in `token`, `_token` or `secret` become `"[redacted]"`. Strings are capped
    at 2048 UTF-8 bytes including the `...[truncated]` marker, never splitting a character. In any `<scheme>://` URL
    inside a string the userinfo is dropped, and so is everything from a `?` or `#` to the end of that line.
  - Exceptions (automatic in `withLogging`/`upstream`, or an `Error` in fields) log as `{type}` only: the name if it
    is class-like and ends in `Error`/`Exception` (else `Error`). `Error.message` and `Error.stack` are never logged: they can hold addresses,
    emails and secrets, and a cached stack keeps an old message that no text filter can reliably separate from frames.
    `event`, `service`, `request_id` must match `[A-Za-z0-9_.:-]{1,128}` (else `invalid.event` / omitted); `upstream`
    is the credential-free hostname of `host` only.
  - Redaction is by key name only. Free text, request/response bodies and relative URLs passed in other fields (or in
    `message`) are NOT made private by it: never pass them.
  - The shim never throws: a failing logger must not break the request.
- Firebase keeps `firebase-functions/logger` with `(message, { event, cause, ... })`; it writes the same keys into
  `jsonPayload`. No shim under `functions/`.
- `.standards.json` opt-in (not read by this release's lint): `"logging": { "export": "deferred" }` -- paid export or
  retention is deferred.

## Manual privacy decisions

- Never log addresses, emails, phone numbers, request bodies, query strings or secret values. The wrapper logs
  `url.pathname` only; put ids, counts and codes in fields, never the visitor's input.
- Invocation logs stay off on every Worker (`invocation_logs = false`): Cloudflare's per-request record holds
  `<Method> <URL>`, and property URLs can carry an address. `head_sampling_rate` stays 1 so errors are never sampled
  away; volume is held down by keeping invocation logs off.
- Pseudonymous ids needed for incident work (for example owner uids) may stay; a new identifier class needs an owner
  decision first.
- Properties never call Slack. Alerting is a read-only audit the coordinator schedules.
