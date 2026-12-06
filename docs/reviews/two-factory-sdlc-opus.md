# Opus simplification review

Target: revision 2 of standards #82, head `5aeaf216c560b79e02e74c4d4df6c9d88bb96a22`.

Reviewer: `claude-opus-5-5`, confirmed by response `modelUsage`. One tool-free review of the supplied proposal; no second Fable pass and no source audit. The following summarizes the returned review and records the maintainer's application, not a verbatim transcript or a second approval.

## Verdict

The planner -> issue -> factory -> PR boundary is sound. Revision 2 wrapped it in a second control plane. Prefer procedure using existing tools; add tooling only for demonstrated repeated gaps.

## Simplifications applied

- Delete snapshot binding, re-attestation records and the new Admitted stage. The planner checks a sufficient issue and promotes it to an existing runnable state.
- Delete new atomic reservation and publication-fence requirements. The planner serializes overlapping scope; the host operator coordinates changes/takeovers with supported holds and acknowledgment. This is procedural exclusion, not an automated race-free guarantee.
- Delete a new dependency-milestone engine. The planner links prerequisites and promotes dependent work only when its required condition is met.
- Delete mandatory cross-host reports, freshness checks, dashboard and reporting-store scope. Each operator reviews/reports its own host.
- Delete mandatory separate delivery items. Record verification on the implementation issue; create a linked delivery issue only when it genuinely needs separate ownership/scheduling.
- Replace a factory-code-gated rollout with a small real procedural trial, then expand and automate only recurring gaps.
- Move review/evidence machinery out of the operating model. Preserve planner ownership, existing issue fields and safety gates, recovery comments, independent direct-work review and verified delivery.

## Qualifications to the returned recommendations

- Retain **Ready** as the new-work promotion convention; current Todo is also runnable, but inventing a transition to Todo would unnecessarily change the draft's convention. No state-map changes in this PR.
- Do not assert that the factory re-parses every contract at grant or that a planner-facing preflight command exists; the source inspection establishes existing missing-field intake checks only.
- Existing intake tests for nonblank acceptance are not proof of semantic quality. The planner checks meaning, scope and supported tooling.
- Do not assume Needs Human is specifically necessary for resume or preserve its runnable mapping forever. Document current semantics, avoid treating it as a hold, and test actual resume behavior before changing mappings.
- Branch protection is not a task-stop mechanism. Queued/active contract changes require operator acknowledgment of supported hold/removal before edits; cancellation must reconcile live work.
- Preserve scoped globs supported by the writing/parser contract; prohibit unrestricted scope, not all wildcard syntax.
- Keep human approvals at their actual phase. Required planning decisions must be resolved, while a later merge/deploy approval need not always prohibit implementation.
- Merge-only completion must be explicit. No default that silently discards deployment obligations.

## Verification and scope

The review produced text only. The main proposal was rewritten using these recommendations and qualifications. Existing Fable dispositions remain historical evidence for revision 2; they do not require restoring mechanisms removed at the owner's request. No new model review, runtime code, config, labels, automated monitor or fleet rollout is implied.
