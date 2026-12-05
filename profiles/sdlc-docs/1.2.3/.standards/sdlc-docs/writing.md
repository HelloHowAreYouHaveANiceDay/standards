# Issue and PR writing

Write the shortest sufficient handoff: plain language, specific titles, enough context to act without guessing. Keep rationale, constraints, unknowns and done criteria inline; link deeper specs and full evidence. No hard word/token cap.

## Issues: the work to do

- Title: name the problem or concrete outcome. Prefer `Preserve the return URL after login` over `Fix auth` or `Phase 2`.
- Why: state the current problem, evidence and intended outcome. Do not prescribe an implementation unless it is a binding decision.
- Acceptance: observable checks, including important failure cases. Discovery work names the question and deliverable, not a guessed solution. No mandatory test-plan fields or per-test essays; see [testing.md](testing.md) for implementation/review discipline.
- Bugs: include minimal reproduction, expected versus actual behavior, and relevant environment/version.
- Factory-ready tasks retain exact `## Owned paths`, `## Acceptance` and `Spec:` fields. Owned paths are repo-relative paths/globs, one per bullet, no labels or comma lists; directory paths end in `/`. Include deleted/renamed files. Use `Spec: none (<reason>)` only where the target's workflow permits no spec; preserve required spec version/AC references elsewhere.
- Growth changes name the post-deploy metric, baseline if known, observation window and owner of the read-back. Do not call a forecast a result.
- Add dependencies, off-limits boundaries or a human decision only when material. A spec link supplements rather than replaces the essential handoff.

## PRs: the change delivered

- Title: say what changed, specifically; use the repo's existing title convention. Avoid an identifier or vague label alone.
- Why and change: explain the reason and consequential implementation choice. Do not narrate the diff or copy the issue.
- Verification: actual command/check and result, with relevant evidence linked. State checks not run and why. Distinguish local checks, CI, deployment and production read-back.
- Link the issue. Use `Closes #n` only for work this PR actually resolves; otherwise use a non-closing reference.
- Add risk/rollback, visible before/after evidence, deviations from the agreed approach, or a reviewer decision when material. Never hide unmet acceptance or remaining work.

Evidence can be three short lines: Changed / Verified / Remaining gaps. Omit empty sections; retain material rationale, issue links, deviations and required fields.

## Keep the signal

Omit empty optional headings, routine N/A lines, generic checklists, work diaries, repeated summaries and pasted logs. Keep exact identifiers/commands and parser-required fields. Do not compress away safety constraints or uncertainty.

Before publishing, check duplicates and the final diff; after publishing, read back the exact title/body and formatting. Keep the description current through review. Workflow permissions still apply: factory workers without code-host access supply rationale/evidence through their permitted result fields; they do not open issues/PRs themselves or add unsupported result keys.

Templates are starting points, not new protocol requirements. Preserve repo-specific required fields and stricter safety/approval rules. See [worked examples](writing-examples.md) only when needed.
