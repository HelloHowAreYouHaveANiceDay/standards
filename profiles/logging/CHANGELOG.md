# logging

Ops/error logging for every property (spec: wiki `projects/spec--logging-standard.md`; standard: `docs/logging.md`).
Platform-native sinks only (Workers Logs, Cloud Logging); `lint.mjs` rules L1-L4 and a zero-dep Worker logger shim
`log.mjs`. Pairs with base.

## 1.0.0

- First release. L1 (Worker wrangler file without `observability.enabled = true`, an explicit `head_sampling_rate` and
  `observability.logs.invocation_logs = false`) fails; asset-only wrangler files are exempt. L2-L4 warn (bare `console.*`
  in Worker server code, secret-named keys in log calls, empty catch) and flip to FAIL in 1.1.0 once followers are clean.
  TOML/JSONC parsed with Node built-ins only; output names `file:line` and never prints a matched value.
- `log.mjs` + `log.d.ts`: `logger`, `withLogging` (request id from `cf-ray`; `request.failed` with the path only on a
  throw or 5xx, then rethrow), `upstream` (`upstream.call` with status, `dur_ms`, `cause`), key-name redaction, 2 KB
  string cap; never throws.
