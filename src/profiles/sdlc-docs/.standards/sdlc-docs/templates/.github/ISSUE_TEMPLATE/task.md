---
name: Task
about: A bounded task or bug with a checkable outcome
---

<!-- The title and body are the coding agent's whole prompt; it never reads issue comments. One PR, about 3 hours of human work; otherwise split. -->

## Why

<!-- Problem, evidence and intended outcome. Bugs: reproduction, expected/actual, relevant version. Copy decisions made only in comments into this body. -->

## Owned paths

- `path/to/owned-file`

<!-- One explicit repo-relative path/glob per bullet, backticked; directories end in /. Include deleted/renamed files. Verify each against the default branch before marking the issue ready; for a new file, verify its parent directory. -->

## Acceptance

- [ ] When <trigger>, <component> must <observable result>.
- [ ] If <failure condition>, <component> must <result>.

<!-- One behavior per item; must/must not block review, should does not. Name values, lists and scopes instead of words like correctly, etc., where possible or all. More than about six items usually means two issues. -->

## Settled before admission (review rules)

- State one rule the reviewer would otherwise have to guess, with the exact value or behavior.

<!-- Optional; delete if empty. Before the issue is ready, ask the review route to read only the issue and list what it would block on; settle each point here. For retries, races, streaming or multi-step work, say what happens on every end path (success, failure, timeout, cancel, restart) and which result wins. Re-files carry every earlier round's findings here. -->

## Out of scope (reviewer: do not block on these)

- Name a deliberate non-goal.

<!-- Optional; delete if empty. A listed item is a decision, not a gap. -->

## Verification

- `exact command or test that proves Acceptance`

<!-- Task-specific checks only; repo-wide build/test commands and conventions belong in AGENTS.md. -->

## Constraints

- Do not change `path/off-limits/`.

<!-- Off-limits paths, approach do/don't, sequencing such as "after #N merges". Growth: metric + read-back window/owner. -->

Spec: <!-- docs/specs/NNNN-slug.md (with version/ACs if required), or none (<reason>) where permitted -->
