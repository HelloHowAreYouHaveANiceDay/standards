---
id: 0000                  # 4 digits; match filename prefix; next free id at PR time
title: <short title>
status: draft             # draft | approved | done
approved:                 # chat agent only: <approved_by> YYYY-MM-DD <link to owner's message>
appetite:                 # required once approved: positive number, USD; owner's number
version: v1               # bump on amendments after approval
reason:                   # when done: shipped | superseded by NNNN | abandoned: <why>
---

# <title>

<!-- Replace the examples with your feature. Write for someone reading on a phone:
short paragraphs, one idea per bullet, descriptive headings. Aim for 2,500 words.
Keep the metadata and exact "What you need to decide now" heading: the checker
validates approval metadata and open questions, not prose quality or test coverage.
Existing coded specs remain valid; do not bulk-convert them or edit approved bodies. -->

## TL;DR

<!-- In a few bullets: the problem, what changes, what stays out, and what needs approval. -->

## What you need to decide now

<!-- At most three choices. For each: concrete question, recommendation and reason,
alternative and consequence. Do not present a recommendation as an owner decision.
This section must be empty (comments are OK) before approved or done status.
Unknown requirements use [NEEDS CLARIFICATION: ...] while draft only. -->

## What the user sees

<!-- Tell a short before/after story with a real example. Explain unfamiliar terms. -->

## Decided

<!-- Binding after approval. Give each decision a short, plain name and explain why.
Example: **Reuse the receipt.** A retry returns the first result, rather than running
work twice. Chat-time decisions belong here; later decisions go in docs/decisions/. -->

## How it works (guidance -- not binding)

<!-- Start with "In short:" and explain the smallest approach. Workers may deviate
with a reason in the PR body. Say "configurable, default X" for tuning numbers. -->

## Acceptance criteria

<!-- Binding checks. Use a meaningful name, [must] or [nice], and an observable
trigger/result in ordinary language. No letter-number vocabulary is required.
[must] protects security, isolation, taint, approvals or data-locality (and other
non-negotiable product guarantees); [nice] is cuttable polish or convenience.
Changing a [must], Decided item or Out item is human-blocked; cutting a [nice]
needs an ADR. Every [must] must be cited by at least one implementation issue and
rechecked before marking done. A checklist is a requirement, not evidence it passed. -->

- [ ] **Safe retry** [must]: If the response is lost and the caller retries the same operation, return its saved result without doing the work again.
- [ ] **Clear progress** [nice]: While work is pending, show that it is still waiting rather than reporting success.

<!-- For longer checks use a named ### heading with a short checklist underneath.
Use descriptive heading links in issues, build steps and reviews; include the spec
path/version and exact check name. Keep names stable within a version. Preserve
old names in a mapping if renamed. Existing tooling that truly needs compact ids
may keep a mapping in an optional technical appendix, not throughout the main text. -->

## Build order (guidance -- not binding)

<!-- Short ordered steps, not a wide code-filled table. For each: what changes,
which named acceptance checks it proves, and any permission or dependency gate.
Progress lives in the repo's chosen issue tracker, not a duplicate status doc. -->

## Risks

<!-- Real failure/trade-off, who bears it, and how it is bounded. -->

## Out

<!-- Binding no-gos. State what this feature deliberately does not do. -->

## Technical appendix (optional)

<!-- Only details the builder/reviewer needs: protocol/schema contracts, moving
parts (new crate/table/state/port/role), evidence links, or legacy reference mapping.
Label binding contracts explicitly; moving detail here does not make it optional.
Do not move owner choices or essential user-facing behavior out of the main text.
Omit this section if it adds nothing. -->

## Changelog

<!-- After approval: date, version, affected decision/check names and why.
Record draft scope changes too when needed to interpret earlier reviews. -->
