# Two-factory SDLC: planning-to-delivery contract

Status: proposal, revision 2 after Fable review; not approved policy or an implemented lifecycle.

## Decision in one paragraph

Keep the diagram's boundary: user intent and durable knowledge inform planning agents; GitHub issues carry self-contained contracts; the Mac and Windows factories implement; PRs return reviewable changes. Add explicit admission authority, recoverable blocks and owned delivery obligations. Reuse the concise issue/PR standard and existing intake parser. Do not add a second queue, mandatory human review of every task, a signature system, a dashboard or a measurement state machine. The goal is valuable executable work, not permanently busy workers.

## Diagram and authority

The supplied diagram shows User -> Slack <-> Agent, User -> Wiki, Wiki -> Agent/Subagents, Agent -> Subagents, Agent/Subagents -> GitHub Issues, Issues -> Factory, Factory -> PRs, and PRs -> User. Subagents also have a direct PR route.

Expand Host into Mac and Windows instances sharing GitHub and the planning record. Keep one configured factory per repo, with no work stealing. Distinguish planning subagents from factory author/judge/resolver workers. Add these labeled boundaries:

```text
User + Wiki -> planner / planning subagents -> Draft issue
              planner attestation + mechanical preflight -> Admitted
              configured host rechecks dynamic conditions -> factory
              PR + CI -> review/approval -> merged
              delivery owner -> deployed -> acceptance verified -> feedback

Hold / handback -> planner | host operator | authorized human -> re-admission
Direct PR -> non-runnable issue + exclusive handoff + independent verifier
```

- The **planner of record**, named on the issue, owns outcome, decomposition, issue quality and admission. Either host's coordinating agent may plan; there is one accountable planner per issue, not one global planning daemon. Planning subagents may publish Draft issues, but only the planner of record authorizes them.
- The planner may self-admit after mechanical preflight passes and it attests checkable acceptance and resolved planning decisions. This is intentional separation of responsibilities, not a requirement for different people. Existing protected decisions still need their authorized human.
- The **factory orchestrator**, not the planning agent, owns execution scheduling and PR publication from supported worker evidence. Workers choose implementation within the admitted contract. They need neither wiki access nor Slack archaeology.
- **haus** owns Mac operations and **tot** owns Windows operations. They route requirement questions to the named planner and protected decisions to an authorized human. Transfer of issue ownership must be explicit.
- Slack is an interaction/notification channel. Durable acceptance, approvals and recovery decisions must be linked from GitHub. Wiki/program/roadmap pages hold durable planning rationale, not factory runtime state.

Factory config is the routing/capacity authority. Factory records describe attempts and execution state; GitHub holds the contract and cross-host-visible delivery evidence. Specs/ADRs in target repos supply binding decisions. Labels are views, not proof of validation or production delivery.

## Planning and writing

Plan independently demonstrable outcomes, not patches or file-count quotas. Establish feasibility, dependencies, supported tooling and bounded edit scope. Keep unresolved product/security/architecture choices out of implementation-ready work. Do not prescribe implementation unless a binding constraint requires it.

Use the writing standard's exact `## Why`, `## Owned paths`, `## Acceptance` and `Spec:` fields. Essential rationale, boundaries and checks stay inline; linked specs supplement them. Bugs add reproduction and expected/actual behavior. Growth work adds metric, known baseline, observation window and read-back owner. Add other fields only when material; this design is not a new issue template.

Keep one parseable dependency representation and use its references in prose, not a second maintained list. GitHub's repository-qualified issue identity already identifies work. Operational metadata adds only planner, admission/contract revision and delivery ownership where policy does not resolve it. No separate routing revision or signature mechanism is required by this proposal.

Unknown paths require bounded discovery, not an unconstrained wildcard. Either establish justified directory scope in planning or create a separate discovery task naming the question, limits and deliverable. The default is an issue through factory admission where the host supports that discovery. A direct discovery PR is an explicit exception under the direct-work rule below. Discovery completion means evidence/plan/probe delivered, not the product change shipped.

For new files, the planner declares creation intent within the existing scope description; no new Owned paths syntax. Mechanical preflight validates path containment and the nearest existing ancestor, not file existence alone. Planned nested directories are allowed. An absent path without explained creation intent is returned for clarification, not repaired by widening scope.

## Lifecycle and admission

Use **Admitted** for the logical authorization, to distinguish it from the existing factory's runnable bucket named Ready. Proposed representation and writers:

| Logical stage | Durable representation | Writer / execution rule |
|---|---|---|
| Draft / Planned | Open GitHub issue with Backlog; planning selection/priority in the plan | Planner/subagent may draft; planner maintains; not runnable |
| Admitted, unclaimed | Ready label plus planner attestation and passing preflight for the contract revision | Planner authorizes; factory verifies before first grant |
| Active / PR review | Existing factory record and phase labels | Factory orchestrator; resume requires recorded admitted snapshot |
| Blocked / handed back | Existing hold/terminal record plus linked recovery comment; unclaimed work remains Backlog | Operator/planner assigns recovery; no new grant until corrected |
| Merged | Existing factory outcome and PR/issue closure | Factory/code-host gates; not proof of deployment |
| Delivery pending / verified | Linked GitHub delivery item and evidence | Named delivery/verifier owner; no factory line held |
| Cancelled | Closed issue with reason and explicit factory cancellation/hold reconciliation if active | Planner/operator; never infer active cancellation from a label alone |

This is a mapping proposal, not a claim that these rules are deployed. Exact precedence for multiple labels must be specified and tested. Non-runnable/blocked/direct-work intent takes precedence over a leftover Ready label.

Current configs map Todo, Needs Human, In Progress and In Review into the factory's Ready bucket. They map HandedBack -> Backlog -> NotReady: handbacks do not inherently re-enter via Needs Human. Draft, Planned and direct-work issues must use Backlog, never Todo. Do not blanket-change resume-related mappings; separate fresh grants from existing runs in the implementation spec.

### Static admission: planner plus shared preflight

The planner runs preflight, corrects mechanical failures, then records attestation for the revision and applies Ready. The planner attests acceptance is meaningful, decisions are resolved, creation intent is justified and remaining approvals are visible. The machine checks parser fields, bounded owned scope, required spec references, resolvable dependency references/cycles and resolvable delivery ownership. Mechanical checks cannot establish product judgment.

Reuse the factory's intake parser: at source `681812d`, `crates/core/src/intake.rs` already implements owned-path and nonblank-acceptance checks, and `next.rs` rejects missing fields. Expose that logic for planner preflight rather than maintaining another parser. The new requirements are explicit planner authorization bound to a revision, richer contract checks and delivery ownership, not a replacement for existing intake. Existing nonblank acceptance is not proof that acceptance is executable.

### Dynamic selection: check on every grant

The factory orchestrator rechecks authorization, cancellation, dependency milestones, unique configured host, qualified tools/CI, capacity and duplicate/conflicting edit scopes on every grant. Dependencies name the needed milestone: merged for source availability, deployed for a runtime dependency, verified when correctness is prerequisite. Cross-host milestone evidence must be GitHub-visible; missing/stale evidence blocks rather than becoming success.

Two admitted issues may overlap while queued, but cannot run concurrently on conflicting paths. Conflict detection and reservation must be atomic within the host scheduler, including operator-registered direct work; a check-then-start race is not sufficient. Preserve existing concurrency when scopes are independent. Exact mechanics and supported path comparison belong in the implementation spec and pilot tests.

### Contract revisions, edits and revocation

Bind admission to a deterministic snapshot of repo/issue identity, title and body (including Why, constraints, owned scope, acceptance, Spec and dependencies), plus resolved binding spec content/revision. Strip only defined transport normalization; do not ask an LLM whether an edit is material. Any change in this snapshot needs re-attestation. This deliberately includes harmless prose corrections: the cost is another preflight, not termination of an active process. Status labels, operator comments, timestamps and admission records are outside the snapshot; the factory never rewrites contract body text to mirror status.

Queued work with a mismatch cannot start. An active worker may finish computation against its immutable admitted snapshot, but a mismatch blocks the next stage and merge/deploy until the planner reconciles and re-admits. A changed scope may require a new run; no automatic acceptance of old results against new criteria. Already-issued CI/review is re-evaluated where the revised contract changes its meaning.

Cancellation/revoked authorization is not a cosmetic edit: operator hold/cancel must prevent further grants and publication actions, and request active termination using the factory's supported controls. Safety-critical revocation is escalated immediately. If the deployed factory cannot enforce the required stop/merge fence, pause the pilot; do not call a label update a cancellation. Publication checks must serialize against recorded revocation; specify that boundary and issue-edit detection limits before activation. Recheck the admitted contract and current permissions before merge/deploy. No mid-run body-edit watcher is required merely to interrupt harmless computation.

## Direct work, execution and recovery

Direct PRs are explicit exceptions for design/docs, supported discovery artifacts, urgent hotfixes or owner-directed implementation. Before starting, the planner records direct ownership on a non-runnable Backlog issue, names an independent verifier and obtains an exclusive handoff from the owning host operator. The operator reconciles existing factory claims and registers/reserves the relevant scope; if work is active, wait for its hold/cancel acknowledgment or finish first. A one-time glance at claims is not exclusivity. Existing approval gates remain. A pilot must prove the chosen exclusion mechanism before concurrent direct work is allowed.

Workers keep existing permissions and supported result fields. The factory orchestrator renders concise PR rationale, actual verification and any deviations/unmet acceptance available in those fields. Do not invent result keys or omit a known failure merely because it lacks a dedicated field: use supported notes/summary or stop publication for clarification. Templates alone cannot change an adapter's explicit PR payload.

On every observed block/handback, the host operator preserves worker evidence and adds a GitHub recovery comment with reason class, accountable owner, next action and next review/escalation time. These are operator metadata, not new mandatory worker result fields:

- CI/tool/auth/service -> host operator; diagnose transient versus persistent failure.
- Missing scope, contradictory acceptance -> planner of record.
- Protected product/security/payment decision -> named authorized human.
- Dependency -> linked issue/PR/delivery item and required milestone.

Retry only after a changed precondition or a diagnosed transient under bounded retry policy. Preserve completed code and evidence; do not clear holds en masse or retry unchanged contradictions. Changed scope goes through admission again. No recovery bypasses code owners, secret boundaries or production approval.

## Two-host operating loop

Proposed procedure: haus and tot review their own host at least daily, assign new blockers and escalate overdue/ownerless items by the next review; outages and revocations need faster intervention. The planner replenishes useful independent slices according to roadmap priority. No arbitrary queue quota and no low-value work to occupy lines.

Use a small timestamped GitHub-visible status item/report per host, maintained by its operator. Each operator's daily review checks the other's report freshness; report an overdue/missing report to the user as unknown, not healthy or idle. This uses shared GitHub, not cross-host disk access. If both agents stop, mutual checking cannot alert: an independently scheduled monitor is a separate operational dependency, not claimed here. Alert freshness thresholds and the publisher/checker schedule must be set before calling this an autonomous watchdog.

The initial portfolio view is a read-only summary over issues and host reports: independently runnable reserve, active capacity, blocker owners/ages, handbacks and delivery obligations, with provenance and collection times. Count intake rejects separately from executed failures. Defer dashboards, utilization time series and additional stores; a snapshot is not historical utilization. Missing cost data stays unknown.

## Delivery and verification

Before admission, each issue resolves its delivery policy and owners from an explicit repo policy or compact issue override. No implicit fleet default of 'ends at merge'. If policy/ownership is missing, the planner must resolve it. A merge-only task is legitimate only when expressly scoped that way.

For deployable work, the planner creates or adopts a non-runnable GitHub delivery issue before admission, linked from the implementation issue, with delivery owner, verifier, target environment and required checks. Existing suitable tracking is reused. Its stable relationship is the implementation issue; once a PR exists, link it too. The factory remains free to close the implementation issue at merge.

The delivery owner is responsible for reconciling merge events into that existing item during daily review and invoking the declared release path or observing an automatic deploy. A future factory merge hook may update it idempotently, keyed by implementation identity and target environment, but no unbuilt hook is assumed. Repeated releases attach new revision evidence to the item. Failure/retry is visible there. This named procedural trigger closes the first rollout's gap without adding a new service.

Deploy evidence identifies actual revision, environment and result, using existing approval rules. The verifier records acceptance against that revision and relevant buyer-flow checks. Only verified linked evidence satisfies a dependent deployed/verified milestone; issue closure alone does not. Failed verification creates linked recovery work and reports impact.

Later growth measurement is an owned due-date/check in the same delivery item or existing experiment record, not new factory states. It consumes no implementation line, distinguishes forecasts from observed results and feeds durable findings back into planning.

## Rollout, acceptance and rollback

1. Record both hosts' own inventory/baseline and inspect current factory source/config/approved specs. The earlier Windows snapshot from tot is context, not a measured Windows baseline. Classify holds/handbacks read-only before changing work.
2. Establish planner/operator ownership and procedural preflight using the existing parser. Select pilot repos and explicit delivery policies. Amend binding specs/ADRs as needed. Writing standards #81 and factory context delivery #308 govern writing/context rollout, not whether planning procedures can begin.
3. For selected pilot issues only, place unapproved work in Backlog, reconcile in-flight work and apply reviewed mapping/authorization changes. No bulk fleet relabel, grandfathered Todo authorization or blanket requeue. Rehearse pause and resume with actual controls first.
4. Pilot procedural admission/recovery on both hosts in an operator-controlled intake window. This is not fail-closed autonomous admission. Use it to identify missing checks and avoid redundant infrastructure.
5. Implement and test the minimal shared preflight/authorization enforcement in factory, grant-time conflict/exclusion and publication fences, plus any required profile/config changes. The autonomous rollout requires these gates even if no pilot bypass was observed. Publish PR bodies through supported evidence, not template assumptions.
6. Prove real valuable delivery on both hosts, plus rejection of malformed/unapproved work without author attempts, independent-scope concurrency, overlapping-scope exclusion, contract mutation, cancellation, restart/resume, direct-work handoff, dependency milestones, CI recovery and protected approval. Delivery obligations must survive issue closure; delayed measurement must not occupy a line.
7. Compare first-pass intake, implementation handback causes, blocker age, verified deliveries and human interventions against each host's baseline; expand repo-by-repo. Update stale Linear-era routing and host procedures in the activation window. Publishing a kit is not follower adoption or observed worker consumption.

Rollback first pauses new intake on the affected host and reads back that pause, then restores reviewed prior config/profiles while preserving records, contracts and delivery items. Keep unadmitted work in Backlog; do not re-enable legacy Todo execution. Resume only individually reconciled admitted snapshots after testing old-binary behavior. If the prior version cannot distinguish safe resume from new grants, leave intake paused for operator recovery. The exact supported pause/resume commands and verified old-version behavior are mandatory implementation-spec/pilot evidence, not invented here.

## Remaining implementation work

Define canonical snapshot/storage, authorization and publication synchronization, multiple-label precedence, direct-scope reservation, parser/preflight command, linked milestone evidence parsing, freshness thresholds and pilot tasks. These must implement the authority and lifecycle decisions above, not choose them anew. No signature system, arbitrary hard token cap or expanded worker result schema is authorized by this proposal.

## Evidence, review and changelog

- Diagram and owner intent: Slack thread 1796439023.668469.
- [Writing/context #81](https://github.com/HelloHowAreYouHaveANiceDay/standards/pull/81), initially inspected at `684600d7caace0f98021fef599692bcd18c734dc`, then open; no fleet adoption claimed. [Factory #308](https://github.com/HelloHowAreYouHaveANiceDay/factory/pull/308) is linked context-delivery work, not an attested deployment here.
- Factory-config read in this thread: Mac 40 repos/2 lines, Windows 14 repos/4 lines, disjoint routing and GitHub trackers. HandedBack maps to Backlog/NotReady; Todo and Needs Human map runnable. These are observations, not changed config.
- Factory source inspected at `681812d3443e77bf0443d92621f02d1c153ad831`: `crates/core/src/intake.rs:27-66`, `crates/core/src/next.rs:1620-1647`. Confirms existing intake checks, not full feasibility/admission or deployed-host equivalence.
- Earlier Mac baseline: 80 current merged tasks, 50 missing-owned-path intake handbacks, 10 CI-timeout holds, oldest approximately 256 hours. Not live promises or combined-host totals. Windows observations came from tot. Existing wiki CLAUDE.md retains stale Linear-era details.
- [Fable review and maintainer qualifications](https://github.com/HelloHowAreYouHaveANiceDay/standards/pull/82#issuecomment-7430878104), on original head `9263a2b`. Disposition: [review record](reviews/two-factory-sdlc-fable.md).
- Revision 2: separates planner attestation/static validation/dynamic grants; defines contract edits and revocation; names delivery and recovery owners; specifies direct-work exclusion, safe pilot and rollback; removes dashboard/signature/measurement-state scope.

This revision changes design documents only, not issue labels, execution authorization, configuration, worker permissions or production.
