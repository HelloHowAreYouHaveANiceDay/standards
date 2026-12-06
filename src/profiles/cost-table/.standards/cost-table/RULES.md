# cost-table rules (vendored from HelloHowAreYouHaveANiceDay/standards; do not edit)

Read before using model costs, subscription shadow spend or runner estimates, or proposing a cost-table update. The table is sourced pricing data, not permission to guess rates or treat estimates as bills.

## Automated gate

`node .standards/check.mjs` runs `node .standards/cost-table/table.mjs --check`. It checks schema, unique IDs/aliases, nonnegative finite rates, HTTPS source URLs and `checked` date shape/parseability. It does not fetch vendor pages or prove that a rate is current or correct.

## Pricing decisions

- Model `input`, `output`, `cache_read` and `cache_write` are USD per million tokens (`usd-per-mtok`). Each model row needs the vendor price-page `source` and `checked` date (YYYY-MM-DD); verify the source when proposing a change, never invent a price or check date.
- `model()` accepts an exact ID or a listed exact alias; unknown IDs throw. Add a sourced, dated row through the kit's normal update/release process, never a guessed or max-rate fallback. Unknown subscriptions also throw.
- List cost is the token breakdown times the corresponding rates. Subscription shadow spend is list cost times `shadow_multiplier` (> 0; 1 for API keys); it is an accounting estimate, not measured subscription billing.
- Runners use USD/minute and a `measured` boolean. An unmeasured runner must have `usd_per_min: 0` and `measured: false`: zero is an unmeasured placeholder, not proof that compute is free. Do not claim measurements you did not take.
- Follower copies are managed files; propose canonical data changes rather than editing vendored rates to fit an appetite.
