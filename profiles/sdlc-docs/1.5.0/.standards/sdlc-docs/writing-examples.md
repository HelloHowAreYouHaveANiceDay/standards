# Writing examples

Illustrations only: paths, issue numbers and results below are fictional, not execution evidence. Load this file only when an example would help.

## Factory-ready bug issue

Bad: `Fix auth` with "Login is broken. Make it work." and the decision to reject external URLs buried in a comment.

Better title: `Preserve the report URL after login`

```markdown
## Why
Opening `/reports/42` while signed out redirects to login. After signing in,
the user lands at `/` instead of the requested report.
Expected: return to `/reports/42`. Actual: `/`. Reproduced in the current
preview on Safari. Decided in review: external return URLs are rejected, not
forwarded, so the fix cannot become an open redirect.

## Owned paths
- `src/auth/redirect.ts`
- `src/auth/redirect.test.ts`

## Acceptance
- [ ] When login succeeds with a same-origin return path, the login handler must redirect to that path.
- [ ] If the return URL is external or protocol-relative (`https://evil.test`, `//evil.test`), the login handler must redirect to `/`.
- [ ] If the return URL is missing, the login handler must redirect to `/`.

## Settled before admission (review rules)
- A return URL is same-origin only when it starts with a single `/` and parses to this origin; anything else, including a malformed URL, falls back to `/`.
- The return path keeps its query string and drops its fragment.

## Out of scope (reviewer: do not block on these)
- Preserving the return path across a password reset or a new account signup.

## Verification
- `npm test -- redirect.test.ts`

## Constraints
- Do not change the session or cookie code in `src/auth/session.ts`.
- Validate the return URL; do not add an allow-list config option.
- Start after #41 (login form refactor) merges.

Spec: none (bounded bug fix, where this repo permits it)
```

One PR, a few hours of work. The full test suite and lint commands live in AGENTS.md, so the issue names only the task-specific test.

## Discovery issue

Title: `Identify why paid report deliveries time out`

```markdown
## Why
Delivery retries have increased. The cause is unknown; do not change production.

## Acceptance
- [ ] Produce a redacted trace showing which step times out and how often.
- [ ] Recommend a bounded fix with supporting evidence, or state what remains unknown.
```

This is not factory-ready until owned paths, verification, constraints and any required spec are supplied.

## PR

Bad: `Auth updates` with a file-by-file diary and the entire issue pasted below it.

Better title: `Keep the requested report path after login`

```markdown
## Why and change
Keep the same-origin return path through the login redirect. Reject external
URLs rather than forwarding them, so the fix does not introduce an open redirect.

## Review focus
- `safeReturnPath()`: only same-origin relative paths pass; `//evil.example` must not.
- Out of scope: remembering the path across browser restarts (#57).

## Verification
- `npm test -- redirect.test.ts`: 6 passed, including the external-URL rejection.
- Preview: opened a report signed out, signed in, returned to that report.
- Production read-back not run; this PR is not deployed.

Closes #42
```
