# Issue and PR writing standard

The standard is [the local writing guide](../src/profiles/sdlc-docs/.standards/sdlc-docs/writing.md), shipped by `sdlc-docs` so workers need neither a kit checkout nor network access to read it. [Worked examples](../src/profiles/sdlc-docs/.standards/sdlc-docs/writing-examples.md) are separate and loaded only when useful.

Reusable starting points:
- [Task/bug issue](../src/profiles/sdlc-docs/.standards/sdlc-docs/templates/.github/ISSUE_TEMPLATE/task.md): factory-ready sections Why, Owned paths, Acceptance, optional settled review rules and out-of-scope lines, Verification, Constraints, Spec; sizing and prompt rules live in the guide's Issues section.
- [PR](../src/profiles/sdlc-docs/.standards/sdlc-docs/templates/.github/PULL_REQUEST_TEMPLATE.md): Why and change, Review focus, Verification, plus Approval needed when an owner review gates the merge.

## Delivery and adoption

Publishing source templates is not adoption. Release a new immutable `sdlc-docs` version, upgrade the follower pin, then run `node .standards/sdlc-docs/docs.mjs --scaffold` in that follower. Scaffold refreshes only the managed AGENTS block and copies absent templates; it preserves existing repo templates and worker notes, so a follower that already has `.github/ISSUE_TEMPLATE/task.md` adopts the factory-ready form by editing it in its adoption PR. Check the resulting diff, local guide and AGENTS pointer before merging the adoption PR. Changes under `.github/` follow the follower's code-owner policy.

Factory workers may not publish issues/PRs: the factory's floor and result schema take precedence. Workers supply rationale, deviations and actual verification in supported result fields. The factory/coordinator must carry these into the final PR; adding a GitHub template does not change an adapter that explicitly sets its own title/body.

The guide is editorial policy, not a new prose linter or replacement for tests, CI, review or approval. Existing parser fields and binding spec requirements remain compatible. Do not bulk-rewrite old issues/specs or claim fleet adoption from a kit release.

## Basis

- [Linear: Write issues, not user stories](https://linear.app/method/write-issues-not-user-stories): concrete tasks, plain language and sufficient context.
- [Google: Writing good CL descriptions](https://google.github.io/eng-practices/review/developer/cl-descriptions.html): specific title, what/why, durable rationale and trade-offs.
- [Bacchelli and Bird, Expectations, Outcomes, and Challenges of Modern Code Review (ICSE 2013)](https://www.microsoft.com/en-us/research/publication/expectations-outcomes-and-challenges-of-modern-code-review/): understanding the change is the reviewer's main challenge; [Greiler: PR templates](https://awesomecodereviews.com/pull-request-template): an issue link is not enough context for review.
- [Kubernetes PR template](https://github.com/kubernetes/kubernetes/blob/master/.github/PULL_REQUEST_TEMPLATE.md): a "Special notes for your reviewer" section, the basis for Review focus.
- [Rails: Bug-report template](https://github.com/rails/rails/blob/main/.github/ISSUE_TEMPLATE/bug_report.md): reproduce, expected/actual, environment.
- [Anthropic: Effective context engineering](https://anthropic.com/engineering/effective-context-engineering-for-ai-agents): high-signal sufficient context, not arbitrary shortness.
- [Anthropic: Agent Skills](https://anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills) and [skill authoring](https://docs.anthropic.com/claude/docs/agents-and-tools/agent-skills/best-practices): progressive disclosure, precise triggers, local references and representative evaluation.
- [OpenAI: Introducing SWE-bench Verified](https://openai.com/index/introducing-swe-bench-verified/): the 0-3 "is the issue well-specified" rating, judged by an engineer who cannot ask for clarification; [why it was retired](https://openai.com/index/why-we-no-longer-evaluate-swe-bench-verified/): tests that enforce implementation details reject correct fixes.
- [GitHub: Best practices for Copilot coding agent tasks](https://docs.github.com/en/copilot/how-tos/agents/copilot-coding-agent/best-practices-for-using-copilot-to-work-on-tasks) and [OpenAI: Codex best practices](https://developers.openai.com/codex/learn/best-practices): problem, complete acceptance criteria, files, constraints and "done when".
- [Anthropic: Claude Code best practices](https://www.anthropic.com/engineering/claude-code-best-practices): tell the agent what it can't see; leave out what it would find by reading the code.
- [EARS (Mavin)](https://alistairmavin.com/ears/): fixed clause order for trigger, state and response, with `If ... then` for unwanted behavior.
- [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) and [US federal clear-writing guidance](https://www.archives.gov/federal-register/write/legal-docs/clear-writing.html): defined obligation words; use "must" instead of "shall".
- INCOSE Guide to Writing Requirements rules R7 vague terms, R9 escape clauses, R10 open-ended clauses, R19 single sentence, R32 state once, R34 universal qualifiers (read via [QRA's summary](https://edu.qracorp.com/hubfs/Automating-The-INCOSE-Guide-For-Writing-Requirements.pdf); INCOSE's own PDFs were not fetchable) and ISO/IEC/IEEE 29148 characteristics: unambiguous, singular, verifiable.
- [Kubernetes KEP template](https://github.com/kubernetes/enhancements/blob/master/keps/NNNN-kep-template/README.md): Non-Goals, because listing them focuses discussion.
- [OpenAI: Custom Code Review rules for Codex](https://developers.openai.com/blog/custom-code-review-rules-for-codex): concise scoped invariants and safe paths; keep mechanical checks in CI.

Our synthesis: the shortest sufficient handoff, a small universal core plus task-specific additions, a few examples, and no unmeasured hard token cap. References are rationale, not extra instructions workers must fetch.
