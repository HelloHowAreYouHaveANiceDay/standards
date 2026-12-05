# Fable review disposition: two-factory SDLC

Historical record for revision 2. The owner subsequently requested simplification rather than another Fable pass. The current operating model and [Opus simplification review](two-factory-sdlc-opus.md) supersede the implementation-heavy recommendations below; they are not outstanding requirements.

Reviewed original head: `9263a2bd75ea05b7116b20ecbf505e6acc56e38f`.

Reviewer model: `claude-fable-5-2`, confirmed by CLI `modelUsage`. The independent pass reviewed the full numbered proposal without source tools. [Original findings and maintainer triage](https://github.com/HelloHowAreYouHaveANiceDay/standards/pull/82#issuecomment-7430878104) remain the unchanged review record. This file records how revision 2 responds; it is not a second Fable approval.

## Disposition

| Finding | Disposition | Revision 2 response |
|---|---|---|
| 1. Admission authority / judgment | Adopted | Planner of record may self-admit after shared mechanical preflight plus explicit attestation; existing protected human decisions remain. Static and dynamic checks have separate owners. |
| 2. Lifecycle/state mapping | Adopted-modified | Adds stage/record/writer mapping; Draft/Planned/direct work use Backlog, not Todo. Current HandedBack already maps Backlog/NotReady, so the proposed automatic Needs Human handback scenario was not adopted as fact. Multiple-label precedence must be tested. |
| 3. Contract mutation | Adopted-modified | Defines deterministic contract snapshot, excluding status/attestation/comment writes. Includes Why/constraints/title as well as paths/acceptance/spec/dependencies, so safety constraints cannot escape revision checks. Harmless edits allow computation to finish but fence progression/publication; cancellation/revocation has explicit stop and publication semantics. Rejects unconditional completion-and-merge against old authority. |
| 4. Grant-time conflict checks | Adopted | Dynamic readiness, dependencies, host capability and conflicts rechecked on every grant; conflict reservation must be atomic, not check-then-start. |
| 5. Delivery obligation trigger | Adopted-modified | Explicit repo/issue delivery policy, pre-created linked GitHub delivery item, named owner/verifier, daily merge reconciliation trigger, revision/environment evidence. Rejects silent fleet-wide merge-only default. Cross-host dependency evidence is GitHub-visible. |
| 6. Existing intake reuse | Adopted, source-qualified | Verified existing parser and missing-field rejection at factory source 681812d. Reuses that parser for preflight, while distinguishing nonblank acceptance from semantic quality and naming new authorization/ownership checks. Does not claim current intake is the complete new gate. |
| 7. Direct-PR exception | Adopted-modified | Non-runnable Backlog issue, named independent verifier, operator exclusive handoff and scope registration, active cancellation/hold acknowledgment. Default discovery goes through admission; direct discovery uses the same explicit exception. A one-time claims check alone is rejected as racy. |
| 8. Planner/coordinator ambiguity | Adopted | One named planner per issue, subagents draft only, planner authorizes; factory orchestrator publishes PRs. Explicit ownership transfer for cross-host recovery. |
| 9. Activation contradictions | Adopted-modified | Inventory -> procedural preflight -> selected issue reconciliation -> controlled pilot -> minimum enforcement -> autonomous rollout. No bulk relabel/grandfathering. Admission is not blocked on writing-template PRs. Rejects making fail-closed enforcement conditional on observing a bypass. |
| 10. Supported result schema | Adopted-modified | Workers use existing fields; factory renders available evidence or stops for clarification. Operators assign recovery metadata in comments. Known unmet acceptance must not be silently omitted for lack of a dedicated field. |
| 11. Stale/dead host | Adopted-modified | Names haus/tot as operators and GitHub-visible reports as shared transport, with mutual freshness review. Explicitly does not claim that mutual checking catches both agents down; independent watchdog remains a separate dependency. |
| 12. New-file paths | Adopted-modified | Planner records creation intent; checks containment and nearest existing ancestor so new nested directories are valid. A missing file or an existing parent alone is not sufficient intent. No new parser syntax. |
| 13. Excess mechanism | Adopted-modified | Drops extra identity/routing metadata, measurement states, utilization time series and dashboard scope. Keeps lightweight owned measurement due dates and evidence because those close real delivery obligations. |

## Proposal-level acceptance checks

Revision 2 must preserve concise parser-required issue fields and existing worker permissions; name admission authority and recovery/delivery owners; split static versus grant-time checks; bound contract edits and publication; provide safe direct-work exclusion and rollback; distinguish procedural pilot from autonomous enforcement; and retain delayed measurement without occupying a line. Those requirements are addressed in the proposal, not claimed implemented in factory.

## Not checked / still required

No new Fable pass, runtime tests, signed builder-ci record, host deployment or fleet adoption is represented by this disposition. The source inspection covered the existing intake parser/rejection only, not the full scheduler, result rendering, revocation or cross-host milestone path. Implementation specs and pilots must verify the proposed fences and supported commands on both deployed versions.
