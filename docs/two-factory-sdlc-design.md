# Two-factory SDLC: operating model

Status: proposal, simplified after Opus review. Procedure over existing tools, not a new orchestration system or a claim of deployed enforcement.

## Flow

```text
User + Wiki + Slack -> agent / planning subagents
  -> GitHub issue in Backlog -> planner checks -> Ready
  -> configured Mac or Windows factory -> PR -> review/merge
  -> deploy and verify where applicable -> feedback to planning

Hold / handback -> named owner -> corrected issue or precondition -> retry
Subagent -> direct PR by explicit exception, without duplicating factory work
```

Each repo belongs to one factory under existing config. GitHub issues are the planning/implementation seam; factories do not need to read the wiki or Slack history. No work stealing or second queue.

## Who owns what

- **Planner of record:** named on the issue; owns outcome, decomposition, issue quality, promotion to Ready and requirement questions. By default also owns delivery follow-through and verification. Either host's agent may plan; planning subagents may draft but do not authorize work.
- **Factory:** schedules implementation within the issue's scope, runs its author/judge/resolver process and publishes PRs from supported worker evidence. Implementation choices belong here unless a binding decision constrains them.
- **Host operator:** haus for Mac, tot for Windows. Owns CI/tool/auth failures, task holds/resumes and direct-work handoffs on that host.
- **Authorized humans:** retain existing protected approvals. No new human approval is required for ordinary tasks.

Transfer ownership explicitly on the issue. Wiki/roadmaps hold durable plans; GitHub holds the work contract and delivery evidence; factory records hold execution detail.

## Write a sufficient issue, not a miniature spec

Use the current concise writing standard: `## Why`, `## Owned paths`, `## Acceptance`, `Spec:`. Preserve the parser-required headings. Explain the outcome, boundaries and observable checks; link deeper evidence instead of pasting it. Add only what matters:

- Bugs: reproduction and expected versus actual behavior.
- Dependencies: links to blocking work and what must be complete before starting.
- Deployable work: target environment and verifier; default owner is the planner.
- Growth: metric, known baseline, observation window and read-back owner.

If scope is unknown, investigate first or file bounded discovery with a question and deliverable. Do not hide uncertainty behind unrestricted owned paths. New files and directories are valid when their creation is intentional and scoped.

## Backlog -> Ready is the planning decision

The planner checks that:

1. Required fields are present, owned paths are valid and acceptance is actually checkable.
2. Binding decisions and dependencies are resolved enough to implement; required planning approvals exist. Later merge/deploy approvals stay visible without necessarily blocking implementation.
3. The configured host supports the needed tooling and checks.
4. No duplicate or overlapping Ready/active work will race this slice. Keep overlapping slices in Backlog until their predecessor finishes; independent work can proceed.
5. Delivery responsibility and the definition of done are clear.

Then promote to Ready. No attestation record, snapshot hash or additional admission label. The existing factory intake rejects missing owned paths/acceptance, but is not a product-quality review or a planner-facing preflight command. Check manually now; reuse the existing parser if a preflight tool becomes useful.

Current configs also treat Todo and Needs Human as runnable, along with active/review phases. Draft, selected-but-unplanned and direct-work issues must stay in Backlog with no runnable labels. Do not treat Needs Human alone as a hold. HandedBack already maps to Backlog/NotReady. This proposal changes no mappings; any later cleanup must preserve existing resume behavior.

## Change or take over work deliberately

Edit freely in Backlog. Before changing queued or active scope, ask the host operator to remove it from execution using supported controls and acknowledge the resulting state. A label edit alone is not proof that an existing task stopped. After correction, repeat the planning checks before retrying. Do not accept old results against changed acceptance without checking them.

For cancellation, record the reason and have the operator reconcile any live task before closing out. Existing review, approval and secret boundaries still apply; no new cancellation protocol is proposed.

The diagram's direct-PR route remains for design/docs, discovery artifacts, urgent hotfixes or explicitly requested direct implementation. Keep its issue non-runnable, name the direct owner and independent reviewer, and coordinate overlapping scope with the host operator before starting. Hold or finish conflicting factory work first, and do not promote overlapping new work during the handoff. This is an operator procedure, not a new reservation service.

## Recovery and daily supply

Each operator reviews their own host daily. For every observed hold/handback, preserve evidence and add a short issue comment: **reason, owner, next action, next review date**.

- CI/tool/auth/service failure -> host operator.
- Missing scope or contradictory acceptance -> planner.
- Protected decision -> named authorized human.
- Dependency -> planner, with the blocker linked.

Retry only after a changed precondition or a diagnosed transient under existing limits. No blanket requeues or repeated unchanged contradictions. Escalate overdue blockers; handle outages and safety issues sooner than the daily review.

Planners keep useful independent work ahead of delivery, ordered by roadmap value. Queue depth is not a target: report the planning/dependency constraint rather than manufacturing filler. Each operator reports its own host; unknown peer state is not idle capacity. No new dashboard or reporting store.

## Testing discipline

Follow the [testing standard](testing.md): acceptance -> one behavior at a time (failing test -> code -> refactor) -> independent verification -> deploy/read-back where applicable. Use existing coverage and the cheapest adequate layer; no test-per-function, coverage quota or mandatory test-plan document. Preserve required spec references and approval/CI gates.

## PRs and done

PRs explain why/what changed, actual verification and remaining gaps without repeating the issue. Workers retain existing permissions/result fields; the factory publisher must carry their supported evidence into the final PR. A template alone does not fix an adapter's explicit PR body.

- **Explicitly merge-only work:** done at merge with required checks/reviews.
- **Deployable work:** done after deployment to the stated environment and acceptance verification. The planner/verifier comments with deployed revision, environment and result, even if the factory closed the issue at merge.
- During daily follow-through, the planner reconciles merged work against deployment/verification evidence. Open a separate linked delivery issue only when release work needs its own owner or schedule, not for every change.
- Failed verification produces linked recovery work. Promote dependent work only when its actual prerequisite is met, not merely because an issue closed.
- Delayed growth measurement is a dated follow-up in the issue or existing experiment record. It occupies no factory line.

## Adopt by using it

Pick a small batch on each host, classify existing holds, and apply this procedure without bulk relabeling or changing active work. Demonstrate ordinary delivery, a repaired handback, a hold/resume and a coordinated direct PR; check whether human intervention and repeated failures decrease. Expand repo by repo and update stale host/Linear-era instructions together.

Build tooling only for concrete repeated gaps: for example, expose the existing intake parser rather than inventing another validator. No mandatory factory rewrite precedes the procedural trial. If a pilot config change is needed, test its resume behavior; stop new promotions and reconcile live tasks before reverting it.

## References and exclusions

Based on Libo's diagram in Slack thread 1796439023.668469, the writing standard in [#81](https://github.com/HelloHowAreYouHaveANiceDay/standards/pull/81), and [Opus simplification review](reviews/two-factory-sdlc-opus.md). Earlier [Fable dispositions](reviews/two-factory-sdlc-fable.md) describe revision 2, not current policy.

No snapshot/attestation protocol, new locks, publication fences, dependency-milestone engine, cross-host watchdog, dashboard, extra worker schema or mandatory delivery-issue system. Existing safety gates remain; this is a procedural contract, not a claim of race-free automated enforcement. No runtime or fleet rollout is included.
