# Issue and PR writing

Write the shortest sufficient handoff: plain language, specific titles, enough context to act without guessing. Keep rationale, constraints, unknowns and done criteria inline; link deeper specs and full evidence. No hard word/token cap.

## Issues: the work to do

The issue is the coding agent's whole prompt. The agent reads the title and body only, never comments: copy any decision made in a comment into the body before the issue is ready. Size each task as one PR, about 3 hours of human-equivalent work; otherwise split it into separate issues. Repo-wide build/test commands and conventions belong in AGENTS.md, not in every issue.

- Title: name the problem or concrete outcome. Prefer `Preserve the return URL after login` over `Fix auth` or `Phase 2`.
- Why: state the current problem, evidence and intended outcome. Do not prescribe an implementation unless it is a binding decision.
- Acceptance: observable checks, including important edge and failure cases. Discovery work names the question and deliverable, not a guessed solution. No mandatory test-plan fields or per-test essays; see [testing.md](testing.md) for implementation/review discipline.
- Bugs: include minimal reproduction, expected versus actual behavior, and relevant environment/version.
- Factory-ready tasks use these sections in order: `## Why`, `## Owned paths`, `## Acceptance`, the optional settled-rules and out-of-scope sections, `## Verification`, `## Constraints`, then the `Spec:` line. Keep the exact `## Owned paths`, `## Acceptance` and `Spec:` fields that parsers read.
- Owned paths: repo-relative paths/globs, one backticked path per bullet directly under the heading, no labels or comma lists; directory paths end in `/`. Include deleted/renamed files. Verify each path against the default branch before marking the issue ready; for a new file, verify its parent directory exists.
- Settled rules and non-goals (optional sections, after Acceptance): before an issue is ready, have the review route read only the issue, as an engineer who cannot ask questions, and list what it would block on. Settle each point in `## Settled before admission (review rules)` with the exact value or behavior. List deliberate non-goals in `## Out of scope (reviewer: do not block on these)`. Reviewers treat both as decisions, not gaps.
- Ready bar: rated by that same reader, the issue is 0 (clear what a successful change is) or 1 (blanks remain, but only one sensible reading). A 2 (several readings) or 3 (unclear what is asked) is not ready.
- Define the semantics, not only the outcome. For retries, races, streaming, caching or multi-step work, say what happens on every end path (success, failure, timeout, cancel, restart), which result wins a race, and what makes a result stale. When these are left open, each review round finds a new edge case and the repair budget runs out.
- Before writing "same as the existing X", check what X actually does on its error paths. If that conflicts with another acceptance item, decide in the issue which one wins.
- Re-files: carry every earlier review round's finding into the body as a settled rule, an acceptance item or an out-of-scope line. Never re-file an unchanged body.
- Verification: the exact commands or tests that prove Acceptance for this task.
- Constraints: off-limits paths, approach do/don't, and sequencing such as "after #N merges".
- Spec: a link, or `Spec: none (<reason>)` only where the target's workflow permits no spec; preserve required spec version/AC references elsewhere. A spec link supplements rather than replaces the essential handoff.
- Growth changes name the post-deploy metric, baseline if known, observation window and owner of the read-back. Do not call a forecast a result.

### Precise, concise acceptance

- One behavior per item: `When <trigger>[, while <state>], <component> must <observable result>.` Write failure cases as `If <unwanted condition>, <component> must <result>.` Split any item that joins two behaviors with "and" or "or".
- Obligation words: `must` and `must not` are binding, and only these block review. `should` is a preference the reviewer reports as non-blocking. `may` is optional. Do not use `shall`.
- Replace words that leave the reader to choose with the value, list, condition or scope they stand for:
  - vague qualities: correctly, properly, robust, gracefully, appropriate, reasonable, fast
  - open lists: etc., such as, including but not limited to
  - escape clauses: where possible, if needed, as appropriate
  - unscoped absolutes: all, any, always, never
- Define each domain term once, in Why or the settled rules, and use it the same way everywhere. State each rule in one place only.
- Describe outcomes, not implementation. Name a function, file or algorithm only when it is a binding decision. Acceptance or tests that encode one implementation reject correct alternatives.
- Leave out what the agent can learn by reading the repo. Include what it cannot see: decisions, owner rules, evidence and what done looks like. Keep rationale in Why, not inside acceptance lines.
- Prefer small issues. More than about six acceptance items, or acceptance much longer than this section, usually means two tasks.

## PRs: the change delivered

- Title: say what changed, specifically; use the repo's existing title convention. Avoid an identifier or vague label alone.
- Why and change: explain the reason and consequential implementation choice. Summarize the part of the issue a reviewer needs; a link alone is not enough, and neither is a copy. Do not narrate the diff.
- Review focus: point the reviewer at the risky or non-obvious part, invariants that must still hold, settled decisions not to reopen, and what is out of scope. Omit it for trivial changes.
- Verification: actual command/check and result, with relevant evidence linked. State checks not run and why. Distinguish local checks, CI, deployment and production read-back.
- Approval needed: when a required owner review gates the merge, name the owner and the protected path or rule that requires it.
- Link the issue. Use `Closes #n` only for work this PR actually resolves; otherwise use a non-closing reference.
- Add risk/rollback, visible before/after evidence, deviations from the agreed approach, or a reviewer decision when material. Never hide unmet acceptance or remaining work.

Evidence can be three short lines: Changed / Verified / Remaining gaps. Generated PRs (factory, bots) follow the same shape; the generator fills these sections from its own evidence. Omit empty sections; retain material rationale, issue links, deviations and required fields.

## Keep the signal

Omit empty optional headings, routine N/A lines, generic checklists, work diaries, repeated summaries and pasted logs. Keep exact identifiers/commands and parser-required fields. Do not compress away safety constraints or uncertainty.

Before publishing, check duplicates and the final diff; after publishing, read back the exact title/body and formatting. Keep the description current through review. Workflow permissions still apply: factory workers without code-host access supply rationale/evidence through their permitted result fields; they do not open issues/PRs themselves or add unsupported result keys.

Templates are starting points, not new protocol requirements. Preserve repo-specific required fields and stricter safety/approval rules. See [worked examples](writing-examples.md) only when needed.
