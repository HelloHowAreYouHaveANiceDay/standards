# Action loop contract

Status: draft for libo's approval. Publication is not adoption or proof of enforcement on either host.

An action loop is a scheduled job that changes the world: deploys, files issues,
audits with follow-up actions, watches factories, or posts index-status/scoreboard
results. This contract applies equally to scheduled and manual runs on Mac and
Windows. It describes behavior, not a new service, scheduler or orchestration framework.

Warehouse loads/builds are data loops, covered separately by **everbeach-analytics
spec 0017 (pipeline runner, being drafted in parallel)**. This document does not
define that runner. Action loops consume its published results and freshness/run
evidence; a recent publication alone does not prove its underlying inputs are fresh.
Existing approval, privacy, CI and deployment gates remain in force.

## Declare the loop

Keep a short declaration beside the existing job/config or runbook. It names:

- Stable loop id; accountable host and agent/operator (not an assumed peer owner).
- Schedule and timezone, expected run/completion cadence, maximum run time, and
  maximum age of useful output. Declare healthy no-op behavior too.
- One public entry point, including its manual invocation and target selector;
  lock scope/location, timeout behavior and operator recovery procedure.
- Inputs with source references, freshness SLAs and the watermark/completion
  evidence used to judge each one; upstream loop owner/run pointer where relevant.
- Action/idempotency keys, post-action checks, bounded retry/backoff and persistent
  transient threshold (elapsed time or consecutive failed checks).
- Run-record location/export, watchdog/checking owner and cadence, and destination
  for results, alerts and handoffs (channel/thread or local artifact consumer).

Use existing config/runbooks and host schedulers. No shared database or identical
absolute paths are required. A host-specific adapter can implement the same contract.

## Before acting: fresh inputs, one entry, one lock

Every invocation, including manual recovery, **MUST** use the declared entry point
and the same lock. Calling a per-target internal function is not a manual run.
Acquire the lock before reading/mutating shared state or creating/removing worktrees;
hold it through action, verification and cleanup. Lock scope covers all competing
writers to the resource, not merely one caller or scheduler. A manual target filter
narrows work, not the safety gate. Use the host's existing lock primitive; do not
introduce a lock service. On contention, record skipped/locked without touching
another run's worktree. Recover an abandoned lock only after checking its owner
is no longer active; a timeout is not permission to steal a live lock.

Check each required input against its declared SLA before its dependent action.
Missing, unknown-age or too-old input means **stale input**: record `input-stale`,
name the source and watermark/age versus SLA, post its episode alert, and do no
dependent action. Independent targets with fresh inputs may continue. Never quietly
use yesterday's data, manufacture a zero, or launch the upstream business job as a
fallback. Check upstream completion/source evidence before calling this a build
failure; name a missed nightly as a dependency problem, not “dbt build or publish.”

## Act once; report the observed world

Key an action by stable intent, not run id: for example repository + intended
revision, finding + target + observation window, or publication + edition. Persist
or discover the prior action/receipt before retrying; search existing issues/posts
as appropriate. A rerun reconciles that action rather than duplicating it. An
ambiguous timeout is not proof that nothing happened.

After an action attempt, **MUST** re-read the authoritative target before reporting
success or failure. For deploys, fetch and validate live `version.json` after the
attempt (using the target's actual version key), compare the intended revision,
and record the observed revision. Exit zero is not live proof; exit nonzero does
not establish that live stayed unchanged. A failed read-back means **unverified**,
with the read failure class and evidence, not a guessed success/failure. Preserve
command outcome separately from observed target state. Issue filing/posting also
requires reading back the exact created/updated object.

## Failures and alert episodes

Record failures even when no alert is due. Declare retry limits, backoff, deadlines
and escalation owner; never retry forever or bypass a safety/approval gate.

| Class | Response |
|---|---|
| `transient` | Network timeout, temporary upstream failure, rate limit or diagnosed temporary conflict: bounded backoff; respect Retry-After. Alert only after the declared persistence threshold. One HTTP 409 alone is not an immediate alert or automatic proof of transience: reconcile target state and classify the actual cause. |
| `credential` | Refused/expired credential: stop affected actions, alert the credential/operator owner promptly; retry after credentials change, not a login storm. |
| `input-stale` | Skip dependent actions and name the stale source/SLA promptly. Recheck next pass; resume only on fresh evidence. |
| `target-specific` | A target's rejected configuration or unmet local gate: record/alert that target, continue independent targets; retry after the target precondition changes. |
| `code` | Loop defect, invariant violation or malformed result: stop the unsafe path, alert operator promptly, retain evidence; repair before retry. |
| `infra` | Missing host tool, unavailable storage, broken scheduler/service or workspace: stop affected work, alert host operator promptly; verify the prerequisite before retry. Temporary outages may use the declared persistence threshold. |

Dedupe by loop + affected target (or shared dependency) + class + stable cause for
one unresolved episode, not by changing error text or revision. A common network
outage produces one dependency alert listing affected scope, not one per repo.
On verified recovery, append a recovery record, clear episode suppression/counters,
and post one recovery line if the episode was alerted. A later recurrence starts
a new episode and can alert again. A pause, skipped target or unrelated successful
pass does not prove recovery. Escalate a continuing episode only on the declared
escalation interval or a material change; keep healthy/unchanged runs quiet.

Alerts are one line: **loop id | target | class | safe error excerpt | run id + record pointer**.
The excerpt is a short allowlisted diagnosis/code, not arbitrary exception text,
secrets, personal data or a raw log tail (see [logging privacy rules](logging.md#2-review-rubric)).
For example, illustrative only:

```text
deploy-watch | example-site | transient | live check timeout; threshold reached | run=example-42 record=<shared evidence reference>
```

## Run evidence and handoffs

Keep append-only records for every run and every selected target, including no-op,
locked, paused, stale, failed and unverified outcomes. Include loop/run id, host,
start/end timestamps, status, failure class (empty when healthy), elapsed seconds,
input watermarks, action key/receipt and verification/evidence pointers. Append a
start then completion record; interrupted starts remain visibly incomplete rather
than being rewritten as success. Store target detail in the existing log/store,
not Slack. Use a common readable export (for example JSON Lines with UTC timestamps)
when native stores differ; declare retention and an accessible reference so both
hosts can read the records or a sanitized export. A private local path alone is
not a cross-host evidence pointer. No new reporting store is required.

A cross-agent/host handoff remains visible in the **originating Slack thread**:
receiver, exact ask, issue/PR/action link, expected result, blockers and next check.
Use the existing [two-factory issue seam](two-factory-sdlc-design.md), with valid
owned paths, acceptance and host prerequisites; do not invent another admission
protocol. Until the receiver acknowledges, report **sent/unacknowledged**. After
acknowledgement, check actual intake/claim state and its evidence before claiming
accepted, queued or running. A Ready label or sent message alone is not pickup.
Rejected/held/returned-to-Backlog work stays visible with reason, owner and next
action. Recheck state before reporting progress; acknowledgement is not delivery.
Peer host state that cannot be read is unknown, never presumed idle or adopted.

## Notice a loop that stopped

An existing scheduler monitor or independent scheduled check acts as watchdog;
the loop cannot detect its own absence. Compare last start, completion and useful
output against the declared cadence/deadline/output age, allowing declared healthy
no-ops. Flag missing runs, stuck/incomplete runs and runs that finish without
required output, with the last record and accountable host/agent. Track source
freshness separately from publication time. Use the same episode/recovery rules.
Name who checks the watchdog's own heartbeat using existing host health checks;
this contract requires no cross-host watchdog service or new dashboard.

## Adoption checklist

Apply after approval, one owned loop at a time; record gaps and owner before claiming compliance.

- [ ] Declaration covers identity, schedule, output, inputs/SLAs, retries, records and watchdog.
- [ ] Scheduled and manual invocations share the entry/lock; concurrent-run and lock-contention checks leave shared work intact.
- [ ] Missing/stale upstream evidence skips dependent action and names the source; healthy no-op is distinct.
- [ ] Rerun/lost-response checks create no duplicate; read-back proves the action, and failed read-back stays unverified.
- [ ] Transient persistence, shared-outage dedupe, recovery clearing and recurrence are exercised; alerts are safe single lines.
- [ ] Run/target records include duration/class and incomplete runs; the other host can read records or their export.
- [ ] A handoff demonstrates acknowledgement, observed claim and visible rejection/hold; watchdog checks exercise missed run/output.

Record the tested version, evidence and remaining exceptions in the existing
issue/runbook. Docs publication, runtime implementation, host rollout and observed
use are separate claims. The owning operator adopts only their own loops; this
draft changes neither host's jobs and does not claim tot's adoption.

Deploy-watch compliance belongs in [standards#66, `release-local watch`](https://github.com/HelloHowAreYouHaveANiceDay/standards/issues/66),
not another patch to the interim `deploy_watch.py`. That issue's current scope
needs reconciliation before implementation: its raw-tail output and direct manual
`deploy` path do not yet establish this contract's alert and shared-lock behavior.
Preserve authorized rollback capability through the declared locked entry point;
this draft neither edits #66 nor overrides its approved scope.

## Incidents behind the contract

These are incident context supplied for this draft, not claims of current breakage:

- **2026-12-07, checkmyfloodzone:** manual invocation of the watcher's per-repo
  function bypassed its global lock. Cron deleted the shared worktree mid-run,
  producing false `spawnSync /bin/sh ENOENT` failure and “live stays 91dc60e” from
  a pre-deploy read. Shared entry/lock and post-attempt read-back prevent those claims.
- **2026-12-04 / 12-10, deploy-watch:** network blips produced per-repo alerts;
  one HTTP 409 alerted immediately; uncleared `reported_err` later hid recurrences.
  Persistence thresholds, shared-outage episodes and recovery clearing address all three.
  The interim script contains ad hoc mitigation, not a portable compliance claim.
- **2026-12-04 onward, [pdfmarkuptool#910](https://github.com/HelloHowAreYouHaveANiceDay/pdfmarkuptool/issues/910#issuecomment-7439440778):**
  missing owned paths caused intake rejection/Backlog while the handoff was reported
  queued; verified pickup later hit missing host tools. Acknowledgement, current
  claim/hold evidence and host preflight are separate checks.
- **2026-12-15, hourly checkout loop:** “dbt build or publish” alerted when the
  nightly had not run; the dependency cause emerged only from raw logs. Declared
  source freshness and upstream run evidence make that diagnosis visible directly.

Drafting authorization and supplied incident context: libo, Slack #everbeach
thread `1795794705.072389`, 2026-12-15. Evidence read: interim
`~/.hermes/scripts/deploy_watch.py`, portfolio ritual/Inbound/Conversion runbooks,
factory-delivery guidance, #66 and #910. Local script/runbook paths describe the
Mac evidence source, not portable runtime dependencies. No new services, profile
release, follower adoption or data runner design is included.
