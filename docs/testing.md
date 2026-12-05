# Testing standard

The canonical policy is [Spec-driven testing](../src/profiles/sdlc-docs/.standards/sdlc-docs/testing.md), shipped locally by `sdlc-docs` so workers need no network access.

Build from acceptance criteria. Test behavior, not implementation. Prove it works before calling it done.

## Adoption

Upgrade the follower to `sdlc-docs@1.2.3` or later, then explicitly run `node .standards/sdlc-docs/docs.mjs --scaffold` to refresh its managed AGENTS retrieval instruction. Inspect the local guide, managed block and preserved repo-specific commands/notes. Existing templates are not overwritten. Keep runtime CI, suite manifests, signing and approval gates unchanged.

Factory built-in prompts must carry the short discipline too; config prompt overrides need separate inspection. A profile release or prompt PR is not follower adoption, a running-binary update or proof of model compliance. Verify those separately. Existing suites are pruned opportunistically or in targeted audits, not by fleet-wide deletion quotas.

## Basis

- Libo's approved scope: Slack thread `1796500437.598009` (spec-driven, test-first, concise behavior-based evidence; no new framework).
- [Claude Code best practices](https://code.claude.com/docs/en/best-practices): runnable checks, failing bug reproductions, independent review against a spec and live app verification. This supports the verification approach, not a claim that strict TDD is a universal requirement.
