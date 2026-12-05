# Standards worker-context audit

## Remote baseline

GitHub default branches observed at `2026-12-05T01:02:52.770731+00:00`. Config fetched at `fc31ae4656f6fe4cab8083a6ce9776b835e7a1f0`. All 54 configured targets were readable: 45 root standards manifests/base RULES, 51 AGENTS files, 26 sdlc-docs selections, zero CONTEXT indexes, and 21 AGENTS files with the exact stale wording `Tasks are Linear DIM issues`. Remote snapshots do not attest deployed worker-clone state.

## Gaps and required fixes

- Source inventory: 29 profiles, 23 local RULES files, six missing (`ci-local`, `cost-table`, `go-base`, `go-strict`, `release-local`, `sdlc-docs`). Canonical AGENTS reaches base only, not selected profile policy. Evidence: `sync.mjs` AGENTS insertion and `src/profiles/base/.standards/RULES.md`.
- Human review/decision rules remain partly kit-only in `docs/analytics.md`, `docs/firebase.md`, `docs/stripe.md`, `docs/ui-kit.md`. Offline lint is not approval, browser evidence or a live audit.
- Vendoring SDLC templates does not activate them; `docs.mjs --scaffold` refreshes actual AGENTS. Existing local templates are preserved.
- Factory tells every role to read AGENTS, but did not explicitly embed selected standards in seeds. Evidence in factory: `prompts/floor.md`, `crates/driver/src/workers.rs`, `crates/core/src/worker.rs`. Native harness discovery is not a delivery guarantee.
- Workers cannot open PRs. Factory opens them; `crates/codehost-github/src/lib.rs::open_change` used branch-as-title and `Opened by dim-factory.`. Templates alone cannot fix explicit API fields. Preserve the factory spec's intentional non-closing issue references.
- Owned paths restrict edits, not prerequisite reference reads. Guidance to write AGENTS/ADRs must not authorize out-of-scope edits.

## Small delivery contract

1. Small AGENTS bootstrap -> deterministic local index of exactly pinned profiles -> applicable local policy. Record versions and when-to-read scope, not entire policy dumps.
2. Show missing legacy guidance explicitly. Keep checkable rules in CI and judgment/approval boundaries in concise local guides.
3. Factory supplies the small entrypoint/index to each role; worker rationale and actual verification travel through supported result fields into the coordinator's PR.
4. Test selection, local links, tampering, stale adoption, preserved notes/templates and all roles. Representative agent tasks test behavior; plumbing tests alone do not prove compliance.
5. Distinguish source merge, immutable release, follower adoption and deployed factory uptake. Never mutate existing published versions.

## Per-target baseline

`none` means no sdlc-docs selection at the snapshot, not necessarily no standards. The kit need not be its own follower.

| Target | Host | Default-branch commit | sdlc-docs | AGENTS |
|---|---|---|---|---|
| agent-at-home | mac | `99832a7ef483` | 1.1.0 | yes |
| anythinginexcel | mac | `c4027d8b4691` | 1.1.0 | yes |
| assistant | windows | `297892735c27` | none | no |
| autocad-cli | mac | `32da45d09460` | none | yes |
| batesmark | mac | `2cfcb2786e40` | 1.1.0 | yes |
| bim-cli | windows | `9c61c5086391` | 1.1.0 | yes |
| bim-cli-plugin | mac | `32f88da8695e` | none | no |
| bim-google | mac | `d8a5bfed8780` | none | yes |
| bim-linear | mac | `8c34fe454778` | none | yes |
| bim-pdf-addin | windows | `b0a3ee230256` | none | yes |
| bimathome | windows | `0dcdb481f787` | 1.1.0 | yes |
| bimisland | mac | `550b351c35cf` | 1.1.0 | yes |
| bimpdf | mac | `138b0b33222d` | 1.1.0 | yes |
| blender-cli | mac | `b9feb848c8bf` | none | yes |
| bro | mac | `4812136c9897` | none | yes |
| buildingtech | mac | `94317df8b4ce` | 1.1.0 | yes |
| checkmyfloodzone | mac | `c6fbb0527206` | none | yes |
| code-cli | mac | `19f4d163cbd1` | none | yes |
| demograb | mac | `293f7b760e2c` | 1.1.0 | yes |
| ecqualify | mac | `53cd2869d85b` | 1.1.0 | yes |
| energy-cli | mac | `bdb26127330d` | none | yes |
| everbeach-analytics | mac | `4bff32066b74` | none | yes |
| excel-cli | mac | `ae4ecf205f3a` | none | yes |
| factory | windows | `bd30a2ec2f2e` | 1.0.0 | yes |
| factory-sandbox | windows | `795f615c4b4a` | none | yes |
| fleet | windows | `579d1ff91a6c` | none | yes |
| howtotrainyourdata | mac | `41ebb68dffa6` | 1.1.0 | yes |
| image-cli | mac | `f74fe0a3e2d8` | none | yes |
| jargraph | mac | `6b711615a724` | none | yes |
| landpast | mac | `cbd56664d789` | 1.1.0 | yes |
| liboli | mac | `aa1129dc6860` | 1.1.0 | yes |
| licfamily | mac | `1fe99a710b29` | 1.1.0 | yes |
| mydeckplan | mac | `31aaf1a4ab69` | 1.1.0 | yes |
| nipples | mac | `61fc5f7a88de` | 1.1.0 | yes |
| nopreciousmodels | mac | `d813453742f3` | 1.1.0 | yes |
| pdf-cli | mac | `cf3f10cd5838` | none | yes |
| pdfdifftool | mac | `1961e772c891` | 1.1.0 | yes |
| pdffillandsign | mac | `44d4e6896407` | 1.1.0 | yes |
| pdfflattener | mac | `c1fe46857c95` | 1.1.0 | yes |
| pdfmarkuptool | mac | `ef3a88dbc250` | 1.1.0 | yes |
| pdfv | windows | `3d26a6481043` | none | yes |
| podcast-cli | mac | `470df88ce1d1` | none | yes |
| revit-cli | windows | `9aaa71746fdb` | none | yes |
| rhino-cli | windows | `c9b514e75e53` | none | yes |
| rules-cli | windows | `b1fb8acf6a08` | none | yes |
| septicsoil | mac | `5656e1e66ec4` | 1.1.0 | yes |
| site-cli | mac | `794c7e2ed5cb` | none | yes |
| sketchup-cli | mac | `7fc3bb87dd18` | none | yes |
| smalltigergroup | mac | `f1479d8b091a` | 1.1.0 | yes |
| standards | windows | `f136b7d8b5ea` | none | no |
| timeandmaterials | mac | `0b21fd91abeb` | 1.1.0 | yes |
| ui-cli | windows | `3505317aaf5c` | none | yes |
| vintagepasta | mac | `2017dcc2c901` | 1.1.0 | yes |
| wiki | windows | `f560daeeebc5` | none | yes |

## Basis and limitations

[Writing prior art](issue-pr-writing.md) records primary sources. Context design follows [Anthropic progressive disclosure](https://anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills), [skill authoring](https://docs.anthropic.com/claude/docs/agents-and-tools/agent-skills/best-practices) and [OpenAI scoped repository rules](https://developers.openai.com/blog/custom-code-review-rules-for-codex). This is applied vendor guidance, not a measured token-saving claim.

Host-local evidence under `~/.hermes/cache/scratch/`: `standards-context-profile-audit.{md,json}`, `standards-context-factory-audit.{md,json,py}`, `standards-context-remote-audit.{json,py}`. Initial local inventory covered 37 exact-name checkouts; the remote pass covered all 54 targets. The table is the portable baseline. No worker was launched and no runtime was changed for the audit.
