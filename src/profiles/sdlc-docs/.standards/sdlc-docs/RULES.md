# sdlc-docs rules (vendored from HelloHowAreYouHaveANiceDay/standards; do not edit)

Read before drafting an issue, PR or factory handoff; implementing/reviewing/testing a spec task; changing docs of record; or proposing a scope/architecture decision.

Read the issue body, the repo's AGENTS.md, then the cited spec's TL;DR, Decided, assigned ACs and Risks/Out before editing. Before drafting an issue, PR or factory handoff, read [writing.md](writing.md); [examples](writing-examples.md) are optional.

For implementation or review, read [testing.md](testing.md): behavior-based evidence, test-first slices, no test-per-function or coverage quota. Existing CI and approval gates still apply.

## Binding WHAT versus discretionary HOW

- Tasks use the repo's configured tracker and preserve its required `Spec: docs/specs/NNNN-slug.md@vN (AC ids)` references; use `none (<reason>)` only where that workflow permits it. Specs live in `docs/specs/`; append-only post-approval decisions in `docs/decisions/`. Current state is spec front matter plus git log/tags plus the configured tracker, not STATUS.md.
- Decided, ACs and Out are binding; Out items are hard no-gos. How it works is guidance. HOW may split, merge or reorder scopes, refactor or deviate with a one-line reason recorded for the PR body.
- WHAT changes (changing or cutting a [must] AC, a Decided item or an Out item) require the issue to be human-blocked; do not guess. In a factory worker result, report the block and needed owner decision to the coordinator instead of taking issue/codehost actions yourself.
- Never self-approve: never set a spec to approved, change appetite or edit an approved spec's body. Discovered work needs a new issue citing the same spec; workers return that finding for coordinator handling, not permission to expand their task.
- An ADR is only for a choice that outlives the PR or cuts a [nice] AC; never copy the spec's Decided list. Routine HOW choices go in the PR body. Factory workers supply these result notes for the coordinator to use; they do not create/edit PRs or perform codehost actions. New spec/ADR IDs use the next free number at PR time; rename on conflict.

## Gate and scaffolding limits

`node .standards/check.mjs` runs the local `docs.mjs` R1-R5 structural checks: docs/front matter, IDs, spec state/approval fields and unresolved clarification sections. It does not judge prose, AC coverage, actual owner approval, tracker state or spend. A populated approval field is not permission to self-approve.

Scaffolding is explicit: `node .standards/sdlc-docs/docs.mjs --scaffold` creates missing docs and refreshes only the managed `kit:sdlc-docs` AGENTS block, preserving repo notes. Normal sync/apply vendors templates but does not refresh that active block. Templates on disk alone are not installed repo instructions; do not overwrite repo-specific setup or conventions.
