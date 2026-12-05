# Two-factory SDLC: planning-to-delivery contract

Status: proposal for design review; not an implemented lifecycle or approved policy.

## Decision in one paragraph

Keep the diagram's separation: user intent and durable knowledge inform agents; agents and their subagents plan; GitHub issues are the durable handoff; the Mac and Windows factories implement; PRs return reviewable changes. Complete that model with explicit admission, recovery and delivery verification. Use the concise issue/PR writing standard rather than a competing template. The goal is valuable, independently executable work, not permanently busy workers.

## Diagram interpretation and changes

The supplied diagram shows User -> Slack <-> Agent, User -> Wiki, Wiki -> Agent and Subagents, Agent -> Subagents, Agent/Subagents -> GitHub Issues, Issues -> Factory, and Factory -> Pull Requests. Subagents also have a direct PR route, and PRs feed back to the user.

Retain those routes with these qualifications:

- Expand Host into two instances: Mac and Windows, each with its own agent, subagents and Factory 1.0. GitHub and the planning record are shared logical services, not two independent product plans.
- Mark the Agent/Subagent -> Issue edge as planning publication, not execution authorization. Add an admission boundary before either factory may claim work.
- Distinguish planning subagents from factory author/judge/resolver workers. The latter are execution internals, not another planning authority.
- Label the direct Subagent -> PR edge as an explicit exception: design/doc work, discovery artifacts, urgent hotfix or owner-directed direct implementation. Direct implementation still needs an issue/reference, independent verification and the same approval gates. It must not race an active factory task.
- Add Factory -> Issue status/evidence, and Hold -> accountable planner/operator. A one-way issue-to-factory arrow hides recovery.
- Extend PR -> merge -> deploy -> verify -> user/planning feedback. PR creation is not delivery. Reusable decisions return to the appropriate wiki/spec; ephemeral status stays in GitHub/the factory record.
- Slack is an interaction and notification channel, not the sole repository of acceptance, approval or blocking decisions.

Conceptual flow (not a new service topology):

```text
User + Wiki -> Agent / planning subagents -> Draft issue
                                      -> admission -> Ready
                                                     |
                                           configured host factory
                                                     |
                                                PR + CI
                                                     |
                                       review / approval -> merged
                                                     |
                                          deploy -> verify -> feedback
                                                     |
                                              later measurement

Hold / handback -> planner | operator | named human -> re-admission
```

## Sources of truth and roles

- Wiki/program/roadmap: outcomes, priority rationale, durable knowledge and planning links. Never a hidden runtime dependency of workers.
- Target-repo spec/ADR: binding architecture and behavior, versioned with code where required.
- GitHub issue: self-contained delivery contract, dependencies, responsible planner and execution authorization.
- Factory config: authoritative repo-to-host routing, capacity and supported execution policy. Do not maintain an independent host map in issue prose.
- Factory record: execution state, attempts, reasons and evidence. Mirror useful status into GitHub; do not pretend labels fully describe it.
- PR/CI: exact change and head-specific verification. Deployment record: deployed revision/environment and read-back evidence.

The coordinating agent owns planning quality and issue maintenance. Subagents may investigate, review and propose bounded slices; the coordinator resolves conflicting proposals and publishes/reconciles them. Each host's operator owns infrastructure recovery. Factories own implementation choices within the admitted contract, independent review and supported code-host actions. Existing human approval rules remain unchanged. A planner may be an agent; this design does not add a mandatory human sign-off to every task.

## Planning and the shortest sufficient contract

Plan outcomes, not patches. Investigate enough to establish feasibility, dependencies, supported tooling and a bounded edit scope. Split by independently demonstrable behavior, not arbitrary file counts. Keep unresolved product/security/architecture choices out of implementation-ready work. Workers choose the implementation unless a decision is binding.

Use the writing standard's existing `## Why`, `## Owned paths`, `## Acceptance` and `Spec:` structure. Preserve exact parser headings. Essential context must be inline; linked specs add detail rather than replace the handoff. Add only material dependencies, non-goals, constraints, risk/approval and deployment information. Bugs include reproduction and expected/actual behavior. Growth work includes metric, known baseline, observation window and read-back owner. Do not paste this design into every issue.

Operational metadata should be compact and machine-readable when tooling is introduced: planner, stable issue identity, routing/config revision, dependencies, admission status and contract revision. Choose its exact storage/schema in the implementation spec; do not invent unsupported factory result fields now. Derive default deploy/verifier owners from repo policy; name overrides only when needed.

Unknown paths are not permission to use an unconstrained wildcard. Either identify a justified bounded directory during planning or file a separate discovery task with a question, limits and an evidence deliverable. Discovery is valid work, but its result is a plan/spec/probe, not a claim that the product change shipped. Any future dynamic scope expansion needs explicit protocol support and re-admission.

## Admission: authorization is separate from selection

Proposed logical stages:

```text
Draft -> Planned -> Ready -> Active -> PR review -> Merged -> Deployed -> Verified
                     |        |
                     +------> Blocked -> corrected contract/precondition -> admission
Draft/Planned/Blocked -> Cancelled (with reason)
Verified -> Measurement due -> Measured (where applicable)
```

These are logical stages, not a demand for eleven GitHub labels or new factory terminal states. A merged issue may close under normal GitHub behavior while its linked delivery obligation remains open. Never rewrite factory `ended:merged` to mean production verification. Define an idempotent linked delivery/measurement record during implementation, with ownership and evidence, instead of keeping an implementation line occupied.

`Ready` authorizes execution only after validating:

1. Required contract sections parse and essential acceptance is checkable.
2. Owned paths exist or intentionally create files within permitted scope; deletions/renames are covered; protected paths preserve approval requirements.
3. Repo has exactly one configured execution host, with required tools and relevant CI support qualified there.
4. Dependencies have achieved the milestone actually needed: merged for source availability, deployed for a runtime dependency, verified if correctness is prerequisite. No cycles or missing references.
5. No duplicate active implementation or conflicting concurrent edit scope. Independent work may proceed up to repo/host capacity; a blocked chain is not runnable reserve.
6. Required planning decisions are recorded. Later merge/deploy approvals may remain pending if repo policy permits implementation beforehand, but must be visible.
7. Deployment/verification responsibility is resolvable from policy or an explicit owner.

Selection for planning is not permission to execute. Current Mac and Windows configs map `Todo`, `Needs Human`, `In Progress` and `In Review` into Ready. Do not simply change all mappings: in-progress states may be necessary for resuming existing work. Audit fresh admission versus resume semantics at the running factory source, then migrate selected/unapproved items into a non-runnable state and enforce authorization on new grants. Test both hosts before activation.

Admission must bind to a contract revision. Material issue edits after admission invalidate that authorization; edits during execution trigger controlled stop/replan, not silent scope mutation. Recheck dependencies and host readiness before grants. Labels alone cannot be an attestable validator. Start with a repeatable operator check, then add a factory-side fail-closed check so a manually applied Ready label cannot bypass it. Reuse a shared validation contract; do not create conflicting planner and factory parsers.

## Execution and recovery

Workers receive the admitted issue snapshot, applicable local standards and binding spec context without wiki access or Slack archaeology. Preserve existing worker permissions and result schema. The coordinator publishes PR title/body from supported worker evidence: why, consequential change, deviations, actual checks and unmet acceptance. GitHub templates alone do not change a factory adapter that sets an explicit body.

Every block/handback records reason class, accountable role/person, next action, relevant evidence and next review/escalation time:

- CI/tool/auth/service failure -> host operator; diagnose transient versus persistent failure.
- Ambiguous scope, missing paths, contradictory acceptance -> originating planner.
- Product/security/payment or other protected decision -> named authorized human.
- Dependency -> actual issue/PR plus required milestone, not a free-text 'waiting'.

A retry requires evidence of a changed precondition or a bounded policy for a diagnosed transient failure. Do not clear holds en masse. Completed code with broken CI should preserve its branch/evidence rather than pay for an unrelated rewrite. Re-admit scope changes; never requeue the same contradiction unchanged. Recovery does not bypass code owners, secret boundaries or production approval.

Proposed operating default: inspect both hosts at least daily; assign newly observed blockers at that review; escalate unresolved ownerless or overdue items on the next review. This is a proposed service expectation, not an already installed scheduler. An actual outage merits earlier intervention.

## Two-host supply and portfolio view

Retain explicit non-overlapping repo ownership; do not introduce work stealing in this pass. Both configs currently use GitHub. Shared reporting should combine read-only host reports with their timestamps and provenance; an unreachable host is unknown, not idle. Each operator remains responsible for its own host.

Show per host and repo: valuable Planned work, admitted runnable work, active lines, independently runnable dependency chains, blocked reasons/ages/owners, handbacks, merged/deployed/verified deliveries and measurement due. Derive utilization from time-series events, not a single slot snapshot. Count intake rejection separately from attempted implementation. Attribute costs only where actual cost data exists.

Refill when runnable reserve cannot cover available independent lines and near-term completions. Prefer roadmap priority and release value; do not manufacture low-value work to hit a queue quota. A useful initial review question is whether each free line has an independent admitted task available, not whether each host has N issues. If not, name the planning or dependency constraint.

## Delivery, verification and feedback

A merge needs required head-specific CI and review. A deploy needs the repo's release mechanism and existing approval; record revision, environment and result. Verification needs issue acceptance on the deployed revision, plus the relevant buyer-flow checks where required. An implementation-only task may legitimately end at merge only when its explicit delivery contract/policy says so; any remaining deployment obligation must have a linked owner.

Failed verification creates a linked defect/recovery item and reports impact; it does not hide behind a green merge count. Delayed business measurement runs outside factory worker occupancy and must distinguish forecast, observed result and unknown attribution. Feed reusable findings into plans and standards; preserve raw attempt detail in the record/logs.

## Rollout and acceptance of this design

1. Review this proposal alongside standards #81 and the existing factory context-delivery work. Writing guidance, local adoption, deployed consumption and PR rendering are distinct deliverables.
2. Reconcile lifecycle/contract with the approved factory spec. Amend binding specs/ADRs before implementation; maintain compatibility with existing issue parser fields and in-flight task resume.
3. Implement admission and result rendering in factory; ship common writing/profile support in standards; host mappings in factory-config; planning/recovery procedures in host skills; durable outcome plans in wiki. Retire stale Linear-era routing documentation in the same activation window.
4. Inventory existing tasks read-only. Classify each hold/handback and preserve evidence. Repair a selected batch without blanket requeues, relabeling the fleet or cancelling active work.
5. Pilot a small set of real valuable tasks on each host, including normal delivery, malformed admission, a dependency block, CI recovery and a human approval gate. Verify direct-PR exceptions cannot duplicate an active claim and material edits invalidate admission.
6. Require evidence: malformed work cannot consume an author attempt; selected-but-unapproved work cannot start; valid work resumes across restart; each blocker has a next action/owner; both hosts produce standards-compliant PR descriptions; deployment/verification obligations remain visible after issue closure. Prove delayed measurement does not hold a line.
7. Compare pilot first-pass admission, implementation handback causes, blocked age, time to verified delivery and human interventions against a recorded baseline. Then roll out repo-by-repo, not via unverified fleet-wide template copies.

Rollback disables the new admission activation and restores reviewed prior config/profiles while preserving issue revisions, attempts and delivery records. It must not accidentally authorize Draft/Planned tasks under legacy Todo mappings. Specify the safe paused intake mode and in-flight resume behavior in the implementation spec before rollout.

## Review decisions

Recommended: GitHub issue as the planning/execution contract; one host per repo; factories do not read the wiki; Ready is validated authorization; direct implementation is an explicit exception; merged and verified are separate outcomes. Keep writing concise and add operational metadata through tooling rather than expanding every issue into a full spec.

Still to settle in the implementation spec: metadata storage and signature/revision mechanism; exact new-grant versus resume authorization semantics; delivery-record representation; escalation delivery/schedule; pilot task selection and accountable operators. These are implementation design decisions, not reasons to relax the contract.

## Evidence and references

- User-supplied Software Factory diagram, Slack thread 1796439023.668469, Libo's cohesive-design request. The source image is attached to that thread.
- [Writing/context standard PR #81](https://github.com/HelloHowAreYouHaveANiceDay/standards/pull/81), inspected at head `684600d7caace0f98021fef599692bcd18c734dc`: OPEN when checked, not a verified fleet rollout. Its writing guide and task template supply the editorial contract used here.
- [Factory context PR #308](https://github.com/HelloHowAreYouHaveANiceDay/factory/pull/308), dependency identified by #81; this proposal does not independently attest its current release/deploy state.
- Factory-config origin/main read during this thread: Mac 40 repos/2 lines; Windows 14 repos/4 lines; disjoint repo keys; both trackers GitHub. Both plan maps admit Todo and Needs Human, in addition to resume-like states.
- Mac record inspected during this thread: 80 current merged tasks; 50 current intake handbacks for missing owned paths; 10 CI-timeout holds, oldest approximately 256 hours. These are baseline observations, not live promises or cross-host totals.
- Windows live queue observations came from tot in this thread, not a Mac-side record query.
- Existing wiki CLAUDE.md still describes a Linear/legacy-factory boundary; retain the decoupling intent but reconcile routing/runtime details before activation.

This pass adds a review artifact only. It changes no labels, task authorization, factory configuration, worker permissions or production deployment.
