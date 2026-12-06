# Writing a spec people can read

The source template is
[`src/profiles/sdlc-docs/.standards/sdlc-docs/templates/docs/specs/0000-template.md`](../src/profiles/sdlc-docs/.standards/sdlc-docs/templates/docs/specs/0000-template.md).
It already exists; this revision makes it readable rather than introducing a second template.
Use short names and heading links, not chains of decision/acceptance/slice codes.
An issue can cite `docs/specs/0007-safe-retry.md@v1`, acceptance **Safe retry**.
For a longer check, use `### Safe retry` and link `#safe-retry`.

Decided, acceptance checks and Out remain binding after approval. Approach and
build order remain guidance. An optional appendix holds builder-only detail;
contracts placed there are still binding when labeled so. Legacy ids may be
mapped there when another tool needs them, but do not make readers decode them.

No validator change is needed: existing R1–R5 checks do not require coded prose.
The exact decide-now heading, approval, appetite and completion rules stay intact.
The checker does not establish coverage or readability; review still must.
Existing specs stay valid and approved bodies must not be rewritten.

This is a source-only change. A maintainer can later add a patch changelog and
run `node scripts/release.mjs sdlc-docs <next-patch>`; no release, tag or follower
pin is changed here. Scaffold copies absent specs only, so an upgraded follower
will not have its existing local template overwritten. Adopt the new template
explicitly after release, never by editing locked `.standards/` bytes.

## A small filled-in example

The following is illustrative, not an approved feature or a budget proposal.
It is deliberately readable without an appendix.

```markdown
---
id: 0007
title: Retry a task without repeating work
status: draft
approved:
appetite:
version: v1
---

# Retry a task without repeating work

## TL;DR

- A dropped connection should not make the same task run twice.
- Retrying returns the saved receipt for the original request.
- This does not add cancellation or a new work queue.

## What you need to decide now

## What the user sees

You ask the factory to retry a failed task. Your phone loses its connection
before the reply arrives. When you tap Retry again, you see the original
request's status instead of starting another attempt.

## Decided

**Reuse the receipt.** Keep the current command ledger as the only record of
accepted requests. A second queue would create two places to reconcile.

## How it works (guidance -- not binding)

In short: save the caller's operation key with the command. Look for that key
before deciding whether the task can accept a new command.

## Acceptance criteria

- [ ] **Safe retry** [must]: Repeating an operation after a lost response returns
  the same receipt and does not enqueue another command, including after restart.
- [ ] **Conflicting request** [must]: Reusing a key for different work is refused.
- [ ] **Honest status** [must]: A pending command is shown as pending, not applied.

## Build order (guidance -- not binding)

1. Add saved-receipt lookup and collision checking. Prove Safe retry and
   Conflicting request with restart and concurrent-request tests.
2. Show the saved status in the client. Prove Honest status with a stopped daemon.

## Risks

A user may assume “accepted” means “finished.” Keep those states visibly distinct.

## Out

- No new queue, cancellation button or automatic retry policy.

## Changelog
```
