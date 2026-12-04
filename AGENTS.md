# AGENTS.md

Before running shell commands, writing scripts or changing code, read the applicable [code and product conventions](docs/CODE-CONVENTIONS.md).

## Worktrees and Git

- Verify the repository, branch, commit and worktree. Fetch relevant refs for work on the latest branch. Use the requested commit, tag or PR for pinned work. Report any baseline you could not verify, and keep read-only work from changing the checkout.
- Choose the checkout and branch based on scope, concurrency and verification needs. Inspect staged, unstaged and untracked changes and preserve other work. Coordinate writes to shared checkouts and refs, and isolate work when writes or runtime resources could conflict. Keep reserved or in-use resources intact.
- Use `dev` as the default development base and integration target. Verify that ordinary PRs use a task branch as the head and `dev` as the base. From a fork, branch from upstream `dev` and push the task branch to your fork. Use `master` through the authorized [release workflow](docs/RELEASE-VERIFICATION.zh-CN.md).
- For maintainers, authorized implementation includes review, validation, signed commit, local `dev` integration, push, remote verification and cleanup within the user's scope. Honor any explicit limits. Commit only task changes and preserve the configured identity, signing and published history. Verify the branch before committing and the signature and destination before pushing. PR or head-push authorization covers only that operation. Merge commits require separate authorization.
- Serialize updates to shared branches. Before integration, re-fetch and reconcile the destination. Prefer fast-forward, verify the integrated result on local `dev`, and check the remote after pushing. If the destination advances, reconcile and rerun affected checks before retrying.
- Stop only task-owned processes. Clean up only unused task-owned resources whose work is safely integrated or otherwise preserved. Delete a remote branch only if its tip still matches the verified commit.

## Implementation and compatibility

- Check existing behavior and the user's acceptance criteria. Prefer the smallest compatible solution, using existing settings, supported extensions or documentation where they meet the goal. Resolve scope changes and consequential product or compatibility decisions with the user.
- Follow the [development setup](.github/CONTRIBUTING.md) for builds. Isolate frontend builds and kernel compilation from the main and user-active checkouts. Use separate writable dependencies, build outputs, ports and profiles as needed. Use test data and preserve the developer instance and shared caches.
- Edit sources and regenerate artifacts. Follow the [generation and companion repository rules](docs/CODE-CONVENTIONS.md#generated-artifacts-and-companion-repositories), including the [API contract and attribute-view generator](docs/API-CONTRACTS.md#generation-and-verification). Synchronize plugin-public TypeScript declarations and constants with Petal in the same task.
- Keep existing encrypted data accessible and recoverable. Follow the [compatibility policy](docs/ENCRYPTED-NOTEBOOK.md#existing-data-compatibility-policy), validate format changes against supported older data, and keep the English and Chinese policies aligned.

## Verification

- Run `gofmt` after Go edits and `pnpm run lint` in `app/` after frontend code changes. Review lint's auto-fixes and use non-mutating checks for read-only work.
- Select checks by behavioral impact and cover the actual diff, including when verifying in isolation. Use integration or end-to-end tests for behavior that crosses components. Update tests, fixtures and mocks while preserving relevant coverage. Broaden coverage for shared or uncertain dependencies and rerun affected checks after integration.
- In `app/`, use `pnpm run test:focused <files>` for bounded changes with direct coverage. Inspect `pnpm run test:changed --explain` before `pnpm run test:affected` for dependency-based selection. See [frontend verification](docs/CODE-CONVENTIONS.md#frontend-verification) for baseline, type-only and browser details.
- For documentation-only changes, check accuracy, links, relevant language counterparts and the diff. Report what passed, failed or was skipped, with any verification limits.

## Language, guides and changelogs

- Use complete translatable phrases and update every locale. Run `python scripts/check-lang-keys.py` after translation changes. Follow the [localization and writing conventions](docs/CODE-CONVENTIONS.md#localization-and-writing).
- For user-visible changes, check and update relevant parts of all five bundled guides in the same change, including shortcut changes and removed behavior. Follow the [bundled guide conventions](docs/CODE-CONVENTIONS.md#bundled-guides) and [`.sy` format](docs/SY-FORMAT.md).
- Generate changelog issue and PR lists with tooling and align unreleased prose with the code. Revise released notes only on explicit request, updating translations and published copies together.

## Issues and PRs

- Use English gitmoji commit subjects. Append an existing related issue or PR's full URL to the subject when applicable. Describe the final change in a plain English PR title.
- Fork contributors use the [issue forms](.github/ISSUE_TEMPLATE), with Feature Request for documentation or workflow suggestions. Maintainers follow the [GitHub and LD246 communication guide](.github/MAINTAINER-COMMUNICATION.md).
- Match the user's language in replies.
