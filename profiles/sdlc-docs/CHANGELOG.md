# sdlc-docs

## 1.5.0

- PR guidance for review: the PR template adds `## Review focus` (risky part, invariants, settled decisions, out of scope) between Why and change and Verification, and an `Approval needed` line when a required owner review gates the merge. Writing guide: summarize the issue rather than only linking it; generated PRs follow the same shape. Worked PR example shows Review focus. Issue template, parser-read fields, `docs.mjs` checker and AGENTS block are unchanged; scaffold still copies only absent templates. 1.4.0 remains byte-identical.

## 1.4.0

- Tighter task specs. Task template: optional `## Settled before admission (review rules)` and `## Out of scope (reviewer: do not block on these)` sections between Acceptance and Verification, and acceptance placeholders in trigger/response form. Writing guide: a ready bar (0-3 well-specified rating by a reader who cannot ask questions; 0 or 1 is ready), pre-admission review-route check, end-path semantics, and a precise-acceptance section (one behavior per item, must/should/may meanings, named replacements for vague words, open lists, escape clauses and unscoped absolutes, terms defined once, outcomes not implementation, leave out what the repo already shows, small issues). Basis adds SWE-bench Verified, Copilot/Codex task guidance, EARS, RFC 2119, INCOSE rules and KEP non-goals. Worked example uses the new form. Parser-read fields and order, the `docs.mjs` checker and AGENTS block are unchanged; scaffold still copies only absent templates. 1.3.1 remains byte-identical.

## 1.3.1

- Format every scaffold template for default Prettier 3.10.0 compatibility, including ts-base followers. No wording or checker changes; existing templates remain copy-if-absent and prior releases remain byte-identical.

## 1.3.0

- Factory-ready task template: Why, Owned paths (backticked, one per bullet), Acceptance (with edge/failure cases), Verification, Constraints, then `Spec:`. Writing guide: the issue title + body are the coding agent's whole prompt (never comments); one PR of about 3 hours, else split; repo-wide build/test/conventions belong in AGENTS.md. One worked factory-ready example. `docs.mjs` checker and AGENTS block unchanged; scaffold still copies only absent templates. 1.2.3 remains byte-identical.

## 1.2.3

- Preserve the established index trigger wording while adding testing/review; use this snapshot for adoption. Supersedes the unpublished 1.2.2 candidate without rewriting its bytes.

## 1.2.2

- Ship concise spec-driven testing policy and local implementation/review retrieval triggers. Clarify behavior-based evidence and brief result reporting; no checker, CI, permissions or approval changes. Prior releases remain byte-identical.

## 1.2.1

- Put issue/PR/factory-handoff triggers within the context index scope budget. Clarify coordinator-bound blocked/discovered-work notes for headless workers. Use explicit issue-template placeholders without trailing whitespace; no checker behavior change. 1.2.0 remains byte-identical.

## 1.2.0

- Ship a local issue/PR writing guide, optional examples and copy-if-absent GitHub templates. Refresh the managed AGENTS writing/handoff instruction; respect the configured tracker and headless factory permissions. Add local SDLC decision rules; R1-R5 remain unchanged.

The SDLC document standard (spec `_design-sdlc-docs/SPEC-v4.md`, section 3) as a kit profile: templates for README.md,
AGENTS.md (with the `kit:sdlc-docs` block), the CLAUDE.md shim, a spec and an ADR, plus one zero-dependency checker,
`docs.mjs`, with five rules (R1 files, R2 front matter, R3 status, R4 ids, R5 approved specs). Pairs with base.
`docs.mjs --scaffold` copies templates that are absent and never overwrites; it only refreshes the AGENTS.md kit block.

## 1.0.0

- First release. Rules R1-R5 as in the spec; stricter readings where the spec is ambiguous: `0000-*` templates never
  count as specs, a missing or non-blank "What you need to decide now" fails an approved/done spec, appetite must be
  positive, ADR date must be YYYY-MM-DD, any non-draft status is held to the approved rules.

## 1.1.0

- SDLC spec v5 (S12). AGENTS.md kit block: binding = Decided, ACs, Out; How it works is guidance (deviate with a reason in the PR body); no spike label; ADRs only for choices that outlive the PR or cut a [nice] AC. Spec template: How it works marked "guidance -- not binding", [must]/[nice] tiering guidance, tuning numbers as "configurable, default X". Checker (docs.mjs) unchanged; AGENTS.md kit block is refreshed by `--scaffold`/sync bump.
