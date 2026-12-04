# AGENTS.md

Before running shell commands, writing scripts or changing code, read the applicable [code and product conventions](#code-and-product-conventions).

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
- Edit sources and regenerate artifacts. Follow the [generation and companion repository rules](#generated-artifacts-and-companion-repositories), including the [API contract and attribute-view generator](docs/API-CONTRACTS.md#generation-and-verification). Synchronize plugin-public TypeScript declarations and constants with Petal in the same task.
- Keep existing encrypted data accessible and recoverable. Follow the [compatibility policy](docs/ENCRYPTED-NOTEBOOK.md#existing-data-compatibility-policy), validate format changes against supported older data, and keep the English and Chinese policies aligned.

## Verification

- Run `gofmt` after Go edits and `pnpm run lint` in `app/` after frontend code changes. Review lint's auto-fixes and use non-mutating checks for read-only work.
- Select checks by behavioral impact and cover the actual diff, including when verifying in isolation. Use integration or end-to-end tests for behavior that crosses components. Update tests, fixtures and mocks while preserving relevant coverage. Broaden coverage for shared or uncertain dependencies and rerun affected checks after integration.
- In `app/`, use `pnpm run test:focused <files>` for bounded changes with direct coverage. Inspect `pnpm run test:changed --explain` before `pnpm run test:affected` for dependency-based selection. See [frontend verification](#frontend-verification) for baseline, type-only and browser details.
- For documentation-only changes, check accuracy, links, relevant language counterparts and the diff. Report what passed, failed or was skipped, with any verification limits.

## Language, guides and changelogs

- Use complete translatable phrases and update every locale. Run `python scripts/check-lang-keys.py` after translation changes. Follow the [localization and writing conventions](#localization-and-writing).
- For user-visible changes, check and update relevant parts of all five bundled guides in the same change, including shortcut changes and removed behavior. Follow the [bundled guide conventions](#bundled-guides) and [`.sy` format](docs/SY-FORMAT.md).
- Generate changelog issue and PR lists with tooling and align unreleased prose with the code. Revise released notes only on explicit request, updating translations and published copies together.

## Issues and PRs

- Use English gitmoji commit subjects. Append an existing related issue or PR's full URL to the subject when applicable. Describe the final change in a plain English PR title.
- Fork contributors use the [issue forms](.github/ISSUE_TEMPLATE), with Feature Request for documentation or workflow suggestions. See [maintainer communication](#maintainer-communication) for GitHub and LD246 workflows.
- Match the user's language in replies.

## Code and product conventions

### Scripting and source style
- Confirm Bash/zsh/PowerShell before shell-specific syntax. Use separate calls with working directories for simple sequences, not chained `cd`; temporary Node/Python scripts for multi-step logic. Avoid PowerShell on Windows unless necessary
- Never pass non-ASCII text through shell pipelines, PowerShell here-strings, `python -c`, or `node -e`; create a UTF-8 file with a file-editing tool and read it instead
- **Comments:** Chinese, wrapped at 120 characters, describing current behavior, not history/comparisons (`不再创建`、`保留旧行为`). Remove comments restating statements, function summaries, or sequence/name/condition/order labels already evident in code. Put implementation details at definitions and flow reasons at calls, without repeating facts. Keep issue links only to explain a current rule. Exception: deprecated data fields/migrations must identify the older shape they read
- **TypeScript/JavaScript:** semicolons, double quotes, spaces. After moving/extracting a symbol, update all callers to import its defining module; do not retain forwarding re-exports merely to avoid updating callers

### UI, CSS and icons
- No `:has()` (performance). Expand groups to comma-separated selectors, not `:is()` (extra matching cost) or `:where()`; use `:where()` only to reduce a single selector's specificity
- Reuse existing components/markup/styles/modifiers in `app/src/assets/scss/component/` (`b3-button`, `b3-select`, `b3-text-field`, established `block__icon` buttons) and menu/dialog/tooltip/drag implementations/APIs before replacements
- Single-choice menus use checked submenu items, not selects: parent right-arrow, desktop hover/mobile tap, existing positioning/implementation
- Feature CSS controls layout (placement/widths/gaps/wrapping), not shared-control height/padding/typography/colors/borders/shadows/states; no deeper selectors, inline styles or `!important` merely to restyle controls
- Explain unmet control requirements; prefer shared extensions/modifiers. Necessary feature exceptions stay narrow, theme-variable-based, keyboard-focus/disabled-aware, retaining useful theme-hook classes. Never repurpose unrelated components (e.g. menus as forms) then cancel their styles
- Check shared controls/classes and theme overrides, light/dark, narrow layouts and large editor fonts; preserve needed layout/touch targets, not indiscriminately remove feature CSS
- Shared `position`/`transform`/`contain`/`overflow` changes need descendant-frame, overlay-coverage and clipping checks; prefer local positioning containers. Settings dialogs also need detail-overlay, top-drag-area and scrollbar checks at different widths
- Never hand-write SVG. Prefer `app/appearance/icons/litheness/icon.js`, otherwise unchanged official [Lucide](https://lucide.dev/icons/) paths, adapting only attributes (e.g. stroke width) to existing style. Add previews to `app/appearance/icons/index.html` in matching order
- Shared desktop/mobile changes inspect/update `app/src/mobile/` in the same task (menus/toolbars/dialogs/interactions/handlers); verify both implementations/shared dependencies and platform interaction. Explain desktop-only changes or missing mobile equivalents

### Configurable menus and docks
- Menu `data-id`/dock keys are persisted: rename/reuse needs same-change visibility/order migration. Resolve docks via `getDockEntryKey` (`app/src/config/entryVisibility/catalog.ts`): `data-entry-id`, then plugin-name/dock-ID mapping of plugin runtime types, then built-in `data-type`
- Add/remove/rename/move/mapping changes update catalog and tests together (type/hierarchy/label/Simple default/default position). Each configurable separator needs stable `data-id`, type `separator`, and catalog order matching declarations for built-in order/custom-profile insertion
- Align parent/child paths. Use `dockOrder.ts` six scopes, not ordinary menu siblings, for dock visibility/order/movement. Preserve placement/hidden entries/unavailable plugin slots/profiles without dock orders
- Test catalog consistency, separators, order migration and plugin slots; no leading/trailing/consecutive separators. `ignore` controls conditional rendering, not exemption from visibility/order configuration

### Configuration, attributes and storage
- Defaults belong in constructors (`NewAppearance`, `NewEditor`, `NewFileTree`, etc.); shared normalization fills missing containers/values. `InitConf` only projects runtime state and runs versioned migrations; no startup helper for one default
- Old `conf.json` lacks new fields; absent sections unmarshal to zero. Plain `bool` is default-false only (exception below); default-true uses `*bool`, non-zero enums `*int`. Initialize constructors; preserve normalization's `nil` branch and saved `false` (`FileTree.CreateDocAtTop`, `Editor.CheckBlockRef`, `Search.HanSensitive`)
- Exception: default-true plain `bool` may intentionally keep old workspaces false and new ones true (`Appearance.MenuMouseScroll`): old uses zero, new constructor
- `POST /api/setting/set<Section>` merges: omitted retains current, `null` restores defaults. Declare `Merge` on `SettingWrite`, not per-field preservation; decode from constructor defaults, never zeroing `null`. Keep request/response `*bool` where wire `null` matters despite persisted plain `bool` (`apicontract.SettingFileTree`)
- Resolve non-zero legacy defaults (`OCR.Auto`) in the load path knowing whether `conf.json` existed, not globals used by constructors/normalizers; a segment missing its decisive field counts as missing
- DOM/UI attributes: `data-`, no extra `sy` (`data-ui-density`); built-in persisted notebook/document/block attributes: `custom-sy-`. Preserve persisted names/compatibility during DOM renames. Constants go beside related `Constants` in `app/src/constants.ts`, not feature modules
- Never use browser `localStorage` directly (including `window`/`globalThis`). New user-facing settings/reader/panel preferences default to namespaced `conf.json`, kernel normalization and `createConfigNamespaceApi().patch` writes
- `local.json` is for growing document/view/transaction-ID maps, transient/session state (scroll/dialog geometry/restored tabs), usage/reading history and plugin runtime state. Frequency is not decisive (`uiLayout` already writes frequently with silent notifications). Neither file syncs; config export includes `conf.json`
- Read `window.siyuan.storage`; update memory/persist workspace `data/storage/local.json` via `setStorageVal` (`app/src/protyle/util/compatibility.ts`), not browser `storage` events

### Platform identification
- Use `applyPlatformClasses()` (`app/src/protyle/util/compatibility.ts`) with mutually exclusive `body--mac`, `body--windows`, `body--linux`, `body--ios`, `body--android`, `body--harmony` classes. Legacy `body--win32`/`body--win32-browser` serve existing third-party themes only; no new consumers
- Never infer frontend platform from kernel host/container or `data-backend`. Root `data-frontend` is UI form (`desktop`, `desktop-window`, `mobile`, `browser-desktop`, `browser-mobile`) for built-in/theme CSS; `data-backend` is third-party-JS-only, never built-in CSS

### API contracts
- Read and follow [docs/API-CONTRACTS.md](docs/API-CONTRACTS.md), including [generation and verification](docs/API-CONTRACTS.md#generation-and-verification). Every kernel HTTP API route needs a typed `kernel/apicontract/` contract bound by `contractHandler`; delete registration and contract together. No `any`/assertion bypasses. Preserve input compatibility, response variants, authorization and encrypted-notebook leases with regressions
- Keep behavior/defaults/constraints/compatibility in contract and maintained Petal declaration comments; user instructions belong in bundled guides. API maintenance-guide changes are limited to contract mechanisms, compatibility policy, generation, test discovery/verification, or explicit requests; align translations, not routine endpoint details, summaries, results or focused commands
- New endpoints enter `docs/API.md`, `docs/API.zh-CN.md`, `docs/API.ja.md` only on explicit request; contracts/generated declarations/regressions remain mandatory. For changed existing endpoints check/update all affected entries across those files without assuming equal coverage. These scope limits override broader guide instructions
- After verifying Petal under cross-repo rules, run `pnpm run api:generate --petal ../../petal` and `pnpm run api:check --petal ../../petal` in `app/`. The example is relative to the generator's `kernel/` directory and assumes sibling Petal; substitute its verified path. Synchronize public Petal declarations; never hand-edit generated output
- Run frontend lint, `go test ./apicontract/...` in `kernel/`, and guide-specified applicable compatibility/route tests. Ensure CI/documented discovery covers new regressions; existing automatic/full-suite discovery needs no doc edits. Change selections/commands only if tests would be missed; report task commands/results in the response or PR

### Source headers
`kernel/**/*.go` and `app/electron/main.ts` start with these exact lines, then a blank line:
```
// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later
```
- Other-language sources have no header; remove existing ones rather than extend the convention. `//go:build` follows a blank line after the header and needs another before `package` or its constraint silently stops applying
- Exempt `kernel/plugin/encoding/` (`grafana/sobek-webapi-encoding`, Apache-2.0) and `kernel/heif/internal/h265heic/` (`roticv/h265`, MIT): retain their own licenses
- Before committing header changes, run `scripts/check-license-headers.mjs` (both directions; scopes in `scripts/license-header.mjs`); CI's check is non-blocking

### Generated artifacts and companion repositories

- Regenerate `app/stage/build/**`, `app/src/types/dist/**`, `app/kernel/SiYuan-Kernel*`, `*.syso`, `kernel/kernel.aar`, `app/pandoc/*` and other generated artifacts from their sources. For `app/stage/protyle/js/lute/lute.min.js`, build with GopherJS in the actual `88250/lute` checkout, commonly under the Go workspace, then copy the result.
- Verify the path, repository, branch, baseline and existing changes of each companion checkout under its own rules. Obtain authorization before creating or downloading a missing repository. Complete independent work and report blocked synchronization or verification.
- Test local Go dependencies using temporary `kernel/go.mod` replacements and exclude them from commits. Preserve existing permanent replacements.
- Synchronize changes under `app/src/types/` and other plugin-public TypeScript declarations or constants with Petal. Add a concise unreleased `petal/CHANGELOG.md` entry before committing Petal changes. Keep Petal's README to the title and `plugin-sample` link, maintain the behavior and lifecycle in declarations, and put executable examples in `plugin-sample`.

### Frontend verification

- In `app/`, `pnpm test` runs the full suite even with file arguments. Use `test:focused` for direct coverage. Review the count and representative dependency chains from `pnpm run test:changed --explain` before running affected tests. The default comparison is the worktree against `HEAD`. To include committed changes, pass `--base <revision>`.
- Run `pnpm run typecheck` first for whole-declaration type-only changes. Retain type dependencies for source-reading and unknown paths, and treat named type bindings and ordinary imports conservatively. Use the full suite for widespread changes or shared test setup.
- In a plain browser use `/stage/build/desktop/`. An Electron User-Agent at `/` selects `/stage/build/app/`, which requires Electron APIs. Electron's main window has no remote-debugging port by default.

### Localization and writing

- Use full translation keys for user-facing phrases. When a phrase needs composition, use one template and verify word order, spacing, punctuation and placeholders in every supported language.
- Add new keys at the top of every `app/appearance/langs/*.json` object using `en.json` as the reference. Append `_kernel` entries with the next numeric key. Indent with one tab per level and translate each locale.
- Preserve `_kernel` Go format argument positions and verbs from `en.json`. Use explicit indexes such as `%[4]s` and `%[3]d` when reordering arguments and retain literal `%%`.
- Use language-appropriate punctuation in UI, comments, guides and docs. Put UI text and punctuation in translations. Use three ASCII periods for ellipses. Omit final periods and their locale equivalents in setting descriptions and user-facing errors. Preserve punctuation between sentences. In locale files use `ld246.com` for `zh-CN.json` and `liuyun.io` elsewhere.
- In Traditional Chinese use `區塊`, `個區塊`, `區塊引用` and `引述區塊`. Preserve unrelated terms such as `分塊` and `覈取方塊`.
- Use ` - ` for navigation levels. Keep Markdown paragraphs, list items and table rows on single lines. Preserve relevant warnings and place instructions by the corresponding control or guide section. See the [documentation index and writing conventions](docs/README.md) for developer docs.

### Bundled guides

- Check English, Simplified Chinese, Traditional Chinese, Japanese and Russian guide counterparts. Enumerate the folders under `app/guide/` and use [`Constants.HELP_PATH`](app/src/constants.ts) to identify them. Translate the text and preserve document and block IDs. Give new blocks fresh IDs and validate edited `.sy` JSON.
- End guide prose with language-appropriate punctuation, or use a colon for prose introducing following content. Omit final periods and their locale equivalents in list items. Preserve the natural punctuation of headings, navigation or reference directories, short labels, standalone links and technical syntax.
- Write each UI path level as a `NodeTextMark` with `TextMarkType: "kbd"` and separate levels with plain `NodeText` containing ` - `. Use one ASCII space between the path and adjacent prose. Omit it at block boundaries, after full-width punctuation and before punctuation.

## Maintainer communication

### GitHub

- Prefer `gh`, including `gh api`. Use repository templates for contributions to other projects and verify issue and PR destinations independently.
- File issues for SiYuan-maintained dependencies in `siyuan-note/siyuan`. Implement and test changes in the dependency repository and link the commits or PRs back. Obtain authorization before moving an existing issue.
- Use English issue titles. Describe bug symptoms objectively. Prefer `Improve ...` for improvements and `Support ...` for new capabilities. Start a maintainer-authored SiYuan issue's Chinese body with its Chinese title, then include the relevant problem, evidence, compatibility decisions and acceptance criteria in task-specific prose. When renaming an issue, prepend the previous title and a blank line to the existing body.
- Make published text stand alone and verify links and references before relying on them. Include relevant conclusions, evidence and verification limits in replies. For Chinese discussions reply in Chinese. For other discussions use the discussion language and Chinese.
- Verify the item identity and requested title, body, state or base changes after writing. Include labels when authorized and supported by the payload. For a label-only request, submission completes the GitHub action.
- For non-ASCII writes on Windows or when shell encoding is uncertain, use a unique temporary UTF-8 JSON file with `gh api --method <method> "<endpoint>" --input "<path>"`. Read back the result, compare the parsed fields and whitespace allowing line-ending normalization, then remove the temporary file. Verify remote state before retrying a failed write.
- Capture UTF-8 output directly with Node or Python, or handle the BOM when using PowerShell 5.1 file output. Use `--jq` for reads of a single text field, removing only the trailing command newline.

### LD246

- Use `User-Agent: SiYuan-Coding-Agent` with `ld246.com`. Read article details from `GET /api/v2/article/{articleId}?p=1` (`data.article`), incrementing `p` for replies. Read Markdown from `GET /article/raw/{articleId}`.
- Send `POST /api/v2/comment` with `articleId` and `commentContent`. Include `commentOriginalCommentId` for a reply to a comment. Update your own comment with `PUT /api/v2/comment/{commentId}` and `commentContent`. Use `commentContentType: "markdown"` for Markdown and omit `commentVisible` to preserve visibility.
- Authenticate with `Authorization: token <LD_TOKEN>` from the environment. On Windows check process, user and machine scopes in order. Keep credentials out of output. Check HTTP status and JSON `code` (`0` is success), report authentication failures and read back any changes.
