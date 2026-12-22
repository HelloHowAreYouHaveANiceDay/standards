# Repository privacy

Read before committing fixtures, captures, reports or personal configuration, publishing data or changing backup jobs. Applies even to private repos. Credential scanning is separate.

- Generate synthetic people, teams, accounts and opaque IDs. Preserve joins with consistent fictional keys, not hashes of real values. Remove profile links, avatar URLs, embedded payloads, transaction echoes and identifying filenames. Test exported fields against an allowlist. Keep real config outside Git; never default a live operation to example IDs.
- Check author and committer identity before committing; use approved no-reply addresses. Review paths, prose, screenshots and generated files. Keep findings out of tickets, logs and PR descriptions.
- Stage first. Run `node .standards/repo-privacy/lint.mjs` **before push** and require the full `node .standards/check.mjs` in clean CI. A PR check is too late to prevent a public branch leak. Findings use one-based positions in `git ls-files --stage -z` from the root; inspect locally, not in shared logs. Fix the source and regenerate. Do not commit an exception list of real values.
- In a trusted checkout only, also pipe a private, external UTF-8 list of names, aliases and IDs (one per line) into `node .standards/repo-privacy/lint.mjs --terms-stdin`. Never feed a private list to unreviewed PR code. This adds whole digit-run checks for numeric IDs and case-insensitive substring checks for other terms with basic HTML apostrophe normalization. Check short-term collisions manually.

The gate checks index paths and non-NUL text for common personal email domains, home paths, Slack-like IDs, selected account UUID fields and Yahoo profile links. It rejects database filenames and SQLite headers. It does not infer arbitrary names, inspect archive contents, LFS objects, submodules, untracked files, Git metadata, earlier commits or external publications. Inspect those separately. An incomplete scan fails.

## Backups and releases

Keep raw backups out of releases, build artifacts, logs and caches by default. Use restricted storage, test restores and keep an independent private copy. Publish only deliberately rebuilt public datasets with a tested schema and inspected contents. A draft, obscure URL or compressed file is not access control.

If explicitly authorized to back up to a dedicated private GitHub repo, pin its exact owner/repo and host in trusted configuration. Immediately before each upload run `node .standards/repo-privacy/private-target.mjs "$BACKUP_REPO" || exit 1` using the same gh host and identity as the upload. Pass that exact target explicitly to the uploader; never fall back to origin. Test that a failed check leaves the local backup intact and makes zero upload calls. This is a point-in-time preflight, not an upload interceptor or a guarantee against later visibility changes.

## Exposure response

Stop publishers, restrict access, preserve verified private recovery copies and rotate exposed credentials. Inventory all refs, commit identities, PR diffs, forks, releases and assets, logs, artifacts, caches and mirrors. Remove exposed copies within authority; verify access from outside. Record counts, not content. Downloads cannot establish who retained copies. A clean head does not purge history. Obtain separate authorization for destructive rewrites; coordinate clones, review retained references with the host and recheck automation before resuming.
