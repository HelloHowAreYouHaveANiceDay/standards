# Writing examples

Illustrations only: paths, issue numbers and results below are fictional, not execution evidence. Load this file only when an example would help.

## Bug issue

Bad: `Fix auth` with "Login is broken. Make it work."

Better title: `Preserve the report URL after login`

```markdown
## Why
Opening `/reports/42` while signed out redirects to login. After signing in,
the user lands at `/` instead of the requested report.
Expected: return to `/reports/42`. Reproduced in the current preview on Safari.

## Owned paths
- src/auth/redirect.ts
- src/auth/redirect.test.ts

## Acceptance
- [ ] A successful login returns to the original same-origin report path.
- [ ] An external return URL is rejected; login falls back to `/`.

Spec: none (bounded bug fix, where this repo permits it)
```

## Discovery issue

Title: `Identify why paid report deliveries time out`

```markdown
## Why
Delivery retries have increased. The cause is unknown; do not change production.

## Acceptance
- [ ] Produce a redacted trace showing which step times out and how often.
- [ ] Recommend a bounded fix with supporting evidence, or state what remains unknown.
```

This is not factory-ready until owned paths and any required spec are supplied.

## PR

Bad: `Auth updates` with a file-by-file diary and the entire issue pasted below it.

Better title: `Keep the requested report path after login`

```markdown
## Why and change
Keep the same-origin return path through the login redirect. Reject external
URLs rather than forwarding them, so the fix does not introduce an open redirect.

## Verification
- `npm test -- redirect.test.ts`: 6 passed, including the external-URL rejection.
- Preview: opened a report signed out, signed in, returned to that report.
- Production read-back not run; this PR is not deployed.

Closes #42
```
