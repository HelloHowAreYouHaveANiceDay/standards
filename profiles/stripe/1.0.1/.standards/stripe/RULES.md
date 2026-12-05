# stripe rules (vendored from HelloHowAreYouHaveANiceDay/standards; do not edit)

Every repo that calls the Stripe API or receives Stripe webhooks. The full standard, with reasons, key model and
runbooks, is the kit's `docs/stripe.md`. Gate: `node .standards/stripe/lint.mjs`, run by `node .standards/check.mjs`;
offline, no credentials, never prints a secret value (only its file and line).

| Rule | Level | Fails when |
|---|---|---|
| S1 | FAIL | a tracked file, or any file under `dist/ build/ out/ .output/ .vercel/output/ .svelte-kit/output/ .wrangler/deploy/` on disk, contains `sk_live_ sk_test_ rk_live_ rk_test_` + 20 chars or `whsec_` + 20 chars |
| S2 | FAIL | `wrangler.toml` / `wrangler.json(c)` `[vars]` or `[env.*.vars]` holds a `STRIPE_*SECRET*` / `*WEBHOOK*` / `*RESTRICTED*` name or an `sk_ rk_ whsec_` value; a tracked `.env*` / `.dev.vars` / `.runtimeconfig.json` mentions Stripe |
| S3 | FAIL | a `VITE_ PUBLIC_ NEXT_PUBLIC_ REACT_APP_ ...` name carries a Stripe secret/webhook/restricted key |
| S4 | FAIL | a source file reads the `Stripe-Signature` header without calling `constructEvent(Async)` / `verify*Signature(`; or Stripe event types are handled and no file reads the header |
| S5 | FAIL | code uses `STRIPE_SECRET_KEY` and no code checks the key is `rk_` (fail closed on a full `sk_` key) |
| S6 | FAIL / WARN | FAIL: the code calls Stripe endpoints and `stripe.scope.json` is missing or malformed. WARN: an endpoint the code calls is not declared |
| S7 | FAIL | `metadata[email|name|phone|...]` or `metadata: { email: ... }` |
| S8 | WARN | a `price_...` id hardcoded in source outside config files |

## stripe.scope.json (repo root)

```json
{
  "key": "STG_STRIPE_CHECKOUT_KEY",
  "permissions": ["Checkout Sessions: Write"],
  "endpoints": ["POST /v1/checkout/sessions", "GET /v1/checkout/sessions/{id}"]
}
```

`key` is the wiki `.env` NAME of the restricted key deployed as `STRIPE_SECRET_KEY` (never a value). `permissions` are
the key's dashboard permissions. `endpoints` are what the code calls; `{id}` or `*` matches one path segment, and
the method is documentation (the lint compares paths). Widen the key only when Stripe 403s naming a permission, in
the same PR that adds the endpoint here.

## Markers

- `standards: fake-stripe-key -- <reason>` on the line allows an S1 match in a tracked test fixture. Never in built
  output.

## Limits (pattern checks, not proofs)

- S1 sees literal keys only; a key split across strings or base64-encoded is not found. The live audit
  (`scripts/stripe-audit.mjs` in the kit) is the backstop for what is actually deployed.
- S4 proves a verify call exists in the handler file, not that it guards every path or uses the raw body.
- S5 proves an `rk_` check exists somewhere, not that it runs before every call.
- S6 finds `/v1/...` string literals and `stripe.<resource>.<verb>(` SDK calls; paths built some other way are
  invisible, and the HTTP method is not compared.
- Test files (`*.test.*`, `*.spec.*`, `test/ tests/ __tests__/ fixtures/ e2e/`) are exempt from S4-S8.

## Manual payment and operator decisions

Read before changing key scope, environments, checkout or webhook handling. Offline pattern matches do not prove ordering, authorization or idempotency (kit `docs/stripe.md`, R1-R6).

- Server keys are restricted `rk_live_`/`rk_test_`, never `sk_`; check before every call, fail closed with 503 for a wrong prefix and log only the prefix. The approved model is one key per capability, shared across products, not per product. Checkout-only sites share `STG_STRIPE_CHECKOUT_KEY`; subscriptions/billing/refunds get a second capability key; that product never widens the shared checkout key. Revisit for different scope, another operator or a leak (cut the affected site to its own key during rotation).
- Preview, dev and CI use sandbox keys only (`rk_test_`/`sk_test_`, `pk_test_`); the server restricted-key rule still applies. Before a secret PUT, the harness checks prefix and API `livemode` against the target; a `*-preview` Worker never gets live keys. The account `sk_live` provisioning key stays only in canonical wiki `.env`, never a Worker/GitHub secret or CI value. Browser code receives `pk_` only.
- Verify `Stripe-Signature` over the raw body before parsing (`constructEventAsync` or HMAC-SHA256, timing-safe compare, 5-minute tolerance). A failed verification returns 400 and changes nothing. Each endpoint has its own `whsec_`; each environment its own endpoint, one enabled endpoint per URL. Live endpoints use the custom domain, never `*.workers.dev`.
- Handlers are idempotent: upsert by session or payment-intent ID; replay changes nothing. Filter `metadata[property]` and the line-item price to your own; metadata is routing, not security, the signature is the gate. Ignored events (other property/sales off) get 2xx; only real write failures get 5xx for retry.
- Price/product IDs come from environment config, never request input or hardcoded source. Metadata never carries buyer identity; pin `Stripe-Version`. Never log full event bodies, request headers, secret/client-secret values or echo Stripe error bodies with request parameters to the browser.

Secret provisioning, key probes, webhook cutovers and live audit belong to the authorized harness/operator, not the code worker. Values stay in canonical wiki `.env` and Worker/Firebase secret storage; document names only, never values in git, logs or chat. Before a secret PUT the harness probes: restricted prefix and matching mode, balance GET 403, checkout-sessions GET 200. The GET-only audit never fixes state: fixes need owner approval for live changes. At cutover verify a test event, disable the old endpoint the same day and update canonical endpoint ID/secret records. Workers return these operator follow-ups; green lint is not permission to execute them.
