# AGENTS.md

Read the relevant [code and product conventions](#code-and-product-conventions) before running shell commands, writing scripts or changing code.

## Worktrees and Git

- Verify the repository, worktree, branch and commit. Fetch relevant refs for latest-branch work and use the requested commit, tag or PR for pinned work. Leave the checkout as found during read-only work.
- Choose the checkout and branch based on scope, concurrency and verification. Inspect and preserve staged, unstaged and untracked work. Coordinate shared writes and ref updates, isolate conflicts and respect reserved or in-use resources.
- Base ordinary development and PRs on `dev`. Verify the task branch as the PR head. Fork contributors branch from upstream `dev` and push to their fork. Reserve `master` for the authorized [release workflow](docs/RELEASE-VERIFICATION.zh-CN.md).
- For maintainers, authorized implementation covers review, validation, signed commit, local `dev` integration, push, remote verification and cleanup within the user's scope. PR or head-push authorization covers only that action. Merge commits require separate authorization.
- Verify the branch before committing and the signature and destination before pushing. Preserve the configured identity, signing and published history. Commit only task changes. Use an English gitmoji subject with the full URL of an existing related issue or PR when applicable.
- Re-fetch before integration and serialize shared branch updates. Prefer fast-forward, verify the integrated result on local `dev` and check the remote after pushing. Reconcile advances in the destination and rerun affected checks before retrying.
- Stop only task-owned processes. Clean up only unused task-owned resources after verifying their work is integrated or preserved. Delete remote branches only when their tips still match the verified commits.

## Implementation and compatibility

- Check existing behavior and acceptance criteria. Prefer the smallest compatible solution, including existing settings, supported extensions or documentation. Resolve scope changes and consequential product or compatibility decisions with the user. Flag blockers that materially affect the requested outcome.
- Follow the [development setup](.github/CONTRIBUTING.md). Isolate frontend builds and kernel compilation from main and user-active checkouts. Use test data and separate writable dependencies, outputs, ports and profiles as needed. Preserve the developer instance and shared caches.
- Follow the [encrypted data compatibility policy](docs/ENCRYPTED-NOTEBOOK.md#existing-data-compatibility-policy). Keep existing data accessible and recoverable, test format changes against supported older data, and align the English and Chinese policies.

## Verification

- Run `gofmt` after Go edits. After frontend code changes run `pnpm run lint` in `app/` and review its auto-fixes. Use non-mutating checks for read-only work.
- Test the actual diff, including in isolated checkouts. Select tests by behavioral impact, use integration or end-to-end tests for cross-component behavior and broaden coverage for shared or uncertain dependencies. Update tests, fixtures and mocks while preserving relevant coverage. Rerun affected checks after integration.
- For documentation-only changes check accuracy, links, relevant language counterparts and the diff.

### Frontend verification

- In `app/`, use `pnpm run test:focused <files>` for bounded changes with direct coverage. For dependency-based selection, review the count and representative chains from `pnpm run test:changed --explain` before `pnpm run test:affected`. The default comparison is against `HEAD`. Pass `--base <revision>` to include committed changes.
- Run `pnpm run typecheck` first for whole-declaration type-only changes. Retain type dependencies for source-reading and unknown paths, and handle named type bindings and ordinary imports conservatively. Use the full suite for widespread changes or shared test setup. `pnpm test` runs the full suite even with file arguments.
- Use `/stage/build/desktop/` in a plain browser. With an Electron User-Agent, `/` selects the Electron-only `/stage/build/app/`. Electron's main window has no remote-debugging port by default.

## Code and product conventions

### Scripting and source style

- Confirm the shell before using shell-specific syntax. Use separate calls with explicit working directories and temporary Node or Python scripts for multi-step logic. Avoid PowerShell on Windows unless needed.
- Write non-ASCII input to UTF-8 files. Keep that text out of shell pipelines, PowerShell here-strings, `python -c` and `node -e`.
- Write comments in Chinese, wrapped at 120 characters. Describe current behavior and omit what the code already shows. Link issues only to explain current rules. For deprecated fields or migrations, identify the historical data shape they read.
- Use semicolons, double quotes and spaces in TypeScript and JavaScript. When moving or extracting a symbol, update callers to import its defining module directly and remove forwarding re-exports.

### UI, CSS and icons

- Keep `:has()` out of stylesheets for performance. Expand selector groups with commas. Use `:where()` only to reduce a single selector's specificity.
- Reuse shared components and styles in `app/src/assets/scss/component/` and existing menu, dialog, tooltip and drag APIs. Use checked submenu items for single choices, with a parent arrow, desktop hover and mobile tap.
- Limit feature CSS to layout and keep shared control styling in shared components. Use shared extensions or modifiers when existing controls fall short. Keep necessary exceptions narrow and theme-variable-based, preserving keyboard focus, disabled behavior and useful theme hooks. Use controls for their intended purpose and avoid deeper selectors, inline styles or `!important` to restyle them.
- Check shared controls and theme overrides, light and dark themes, narrow layouts, large editor fonts and touch targets. Prefer local positioning containers. For shared `position`, `transform`, `contain` or `overflow` changes, check descendant frames, overlay coverage and clipping. Verify detail overlays, top drag areas and scrollbars across settings dialog widths.
- Prefer paths from `app/appearance/icons/litheness/icon.js` and fall back to official [Lucide](https://lucide.dev/icons/) paths. Adapt only attributes such as stroke width. Add previews to `app/appearance/icons/index.html` in matching order.
- Check desktop and mobile applicability for UI or behavior changes. Inspect and update `app/src/mobile/` alongside desktop for shared changes. Verify both implementations, shared dependencies and platform interactions.

### Configurable menus and docks

- Migrate persisted menu `data-id` or dock keys when renaming or reusing them, preserving visibility and order. In `app/src/config/entryVisibility/catalog.ts`, `getDockEntryKey` tries `data-entry-id`, then the plugin-name and dock-ID mapping for plugin runtime types, then built-in `data-type`.
- Update the catalog and tests with entry or mapping changes. Verify type, hierarchy, label, Simple default and default position. Each configurable separator needs a stable `data-id`, type `separator` and catalog order matching declarations for built-in order and custom-profile insertion.
- Align parent and child paths. Use the six `dockOrder.ts` scopes for dock visibility, order and movement. Preserve placement, hidden entries, unavailable plugin slots and profiles without dock orders.
- Test catalog consistency, order migration, plugin slots and separators. Place separators only between entries, one per gap. Apply visibility and order configuration to entries with `ignore`, which only controls conditional rendering.

### Configuration, attributes and storage

- Set defaults in constructors and fill missing containers and values through shared normalization. Reserve `InitConf` for runtime projection and versioned migrations.
- Missing sections in old `conf.json` unmarshal to zero. Use plain `bool` for default-false, `*bool` for default-true and `*int` for non-zero enum defaults. Preserve normalization's `nil` branch and saved `false`. Use a default-true plain `bool` when old workspaces intentionally keep `false`, as in `Appearance.MenuMouseScroll`.
- Resolve legacy non-zero defaults such as `OCR.Auto` in the load path using whether `conf.json` existed. Treat a section missing its decisive field as absent.
- For `POST /api/setting/set<Section>`, declare `Merge` on `SettingWrite`. Omitted fields keep current values and `null` restores defaults. Decode from constructor defaults and keep request and response `*bool` where wire `null` matters, as in `apicontract.SettingFileTree`.
- Use `data-` for DOM and UI attributes such as `data-ui-density`, and `custom-sy-` for built-in persisted notebook, document and block attributes. Preserve persisted names and compatibility during DOM renames. Place constants beside related entries in `app/src/constants.ts`.
- Keep direct browser `localStorage` access out of application code, including through `window` or `globalThis`. Default user-facing settings and preferences to namespaced `conf.json` with kernel normalization and `createConfigNamespaceApi().patch`.
- Use `local.json` for growing document, view or transaction ID maps, transient or session state, usage or reading history and plugin runtime state. Choose storage by purpose regardless of write frequency. Both files stay local and config export includes `conf.json`.
- Read `window.siyuan.storage`. Use `setStorageVal` in `app/src/protyle/util/compatibility.ts` to update memory and persist `data/storage/local.json`. Keep browser storage events out of this flow.

### Platform identification

- Use `applyPlatformClasses()` in `app/src/protyle/util/compatibility.ts` for mutually exclusive `body--mac`, `body--windows`, `body--linux`, `body--android`, `body--ios` and `body--harmony`. Reserve `body--win32` and `body--win32-browser` for existing third-party themes.
- Use root `data-frontend` for UI form in built-in and theme CSS (`desktop`, `desktop-window`, `mobile`, `browser-desktop`, `browser-mobile`). Reserve `data-backend` for third-party JavaScript. Identify frontend platform independently of the kernel host or container.

### Generated artifacts and companion repositories

- Regenerate artifacts from their sources, including `app/stage/build/**`, `app/src/types/dist/**`, `app/kernel/SiYuan-Kernel*`, `*.syso`, `kernel/kernel.aar` and `app/pandoc/*`. Generate `app/stage/protyle/js/lute/lute.min.js` with GopherJS in the actual `88250/lute` checkout, usually under the Go workspace, then copy it back.
- Verify companion checkouts' paths, identities, branches, baselines and existing changes under their own rules. Obtain authorization before creating or downloading a missing checkout. Complete independent work when synchronization or verification is blocked.
- Test local Go dependencies with temporary `kernel/go.mod` replacements. Exclude temporary replacements from commits and preserve permanent ones.
- Synchronize changes under `app/src/types/` and other plugin-public TypeScript declarations or constants with Petal in the same task. Add a concise unreleased `petal/CHANGELOG.md` entry before committing Petal changes. Keep Petal's README to its title and `plugin-sample` link, API behavior and lifecycle in declarations, and executable examples in `plugin-sample`.

### API contracts

- Follow [API contracts](docs/API-CONTRACTS.md). Bind each kernel HTTP API route to a typed `kernel/apicontract/` contract through `contractHandler` and remove the registration and contract together. Preserve input compatibility, response variants, authorization and encrypted notebook leases with regression checks. Keep `any` and assertion bypasses out of contract handling.
- Document behavior, defaults, constraints and compatibility in contract and Petal declaration comments. Put user instructions in bundled guides. Update the API maintenance guide and its translation for changes to contract mechanics, compatibility policy, generation, test discovery or verification rules, or on explicit request. Keep routine endpoint details, summaries, results and focused commands out of that guide.
- Update affected existing endpoint entries across `docs/API.md`, `docs/API.zh-CN.md` and `docs/API.ja.md` according to their coverage. Add new endpoints to those references only on explicit request. Always maintain contracts, generated declarations and regressions.
- For API contracts and attribute-view capabilities, follow [generation and verification](docs/API-CONTRACTS.md#generation-and-verification). After verifying Petal, run `pnpm run api:generate --petal ../../petal` and `pnpm run api:check --petal ../../petal` in `app/`. The path is relative to `kernel/`. Use the verified Petal path if it differs.
- For API changes run frontend lint, `go test ./apicontract/...` in `kernel/`, and relevant compatibility and route tests from the guide. Ensure CI and documented test discovery cover regressions. Update test discovery only when it would otherwise miss tests.

### Source headers

Start `kernel/**/*.go` and `app/electron/main.ts` with these exact lines and a blank line.

```
// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later
```

- Remove headers from other-language sources. Keep the upstream headers as exceptions in `kernel/plugin/encoding/` (`grafana/sobek-webapi-encoding`, Apache-2.0) and `kernel/heif/internal/h265heic/` (`roticv/h265`, MIT).
- Separate `//go:build` from both the header and the package declaration with blank lines.
- Before committing header changes, run `scripts/check-license-headers.mjs`. It checks both directions with scopes defined in `scripts/license-header.mjs`. The CI check is non-blocking.

## Language, guides and changelogs

### Localization and writing

- Use complete phrase keys and a single translatable template for composed phrases. Verify word order, spacing, punctuation and placeholders in every locale. Add keys at the top of each `app/appearance/langs/*.json` object using `en.json` as the reference. Append `_kernel` entries with the next numeric key. Use one tab per indent level, translate every locale and run `python scripts/check-lang-keys.py`.
- Preserve `_kernel` Go format argument positions and verbs from `en.json`. Use explicit indexes like `%[4]s` and `%[3]d` when reordering arguments and retain literal `%%`.
- Put UI text and punctuation in translations. Use locale-appropriate punctuation and three ASCII periods for ellipses. Omit final periods and their locale equivalents in setting descriptions and user-facing errors. Keep punctuation between sentences. In locale files use `ld246.com` for `zh-CN.json` and `liuyun.io` elsewhere.
- In Traditional Chinese use `區塊`, `個區塊`, `區塊引用` and `引述區塊`. Preserve unrelated terms such as `分塊` and `覈取方塊`.
- Separate navigation levels with ` - `. Keep Markdown paragraphs, list items and table rows on single lines. Preserve relevant warnings and place instructions by their control or guide section. See the [documentation index and writing conventions](docs/README.md) for developer docs.

### Bundled guides

- Update bundled guides when a change makes existing instructions inaccurate or introduces a workflow that needs documentation. When editing guides, keep the English, Simplified Chinese, Traditional Chinese, Japanese and Russian versions aligned. Enumerate `app/guide/` and find each counterpart via [`Constants.HELP_PATH`](app/src/constants.ts).
- Use plain, natural language to explain what users can do, where to start and how to complete the task. Avoid developer jargon, implementation details and changelog-style descriptions.
- Assume familiarity with common software interactions. Skip routine steps and confirmations that are clear from the interface. Avoid describing every button or menu item.
- Keep non-obvious steps, prerequisites, limitations and platform differences that affect the task. Preserve warnings about irreversible actions and risks to user data.
- Match the tone and level of detail of related sections. Integrate changes into existing explanations, remove repetition and avoid separate notes for minor changes.
- During review, omit a sentence if users can still complete the task without it and are no more likely to misunderstand a step, make a mistake or lose data.
- Follow the [`.sy` format](docs/SY-FORMAT.md). Translate text, preserve document and block IDs, give new blocks fresh IDs and validate edited JSON.
- End guide prose with appropriate locale punctuation, using a colon to introduce following content where needed. Omit final periods and their locale equivalents in list items. Preserve natural punctuation in headings, navigation or reference directories, short labels, standalone links and technical syntax.
- Use one `NodeTextMark` with `TextMarkType: "kbd"` per UI path level and plain `NodeText` for separators. Use one ASCII space between the path and adjacent prose, except at block boundaries, after full-width punctuation or before punctuation.

### Changelogs

Generate issue and PR lists with tooling and align unreleased prose with the code. Revise released notes only on explicit request, updating translations and published copies together.

## External communication

Use the user's language in chat. Make published messages stand alone with verified links and references.

### GitHub

- Security reviews and vulnerability reports must follow the scope, exclusions, exceptions, and disclosure process in the [security policy](.github/SECURITY.md).
- Use the `gh` CLI, including `gh api`, for GitHub operations. Exclude GitHub connector tools from these operations. Use the target repository's templates for other projects and verify issue and PR destinations independently. Fork contributors use the [issue forms](.github/ISSUE_TEMPLATE), with Feature Request for documentation or workflow suggestions.
- File issues for SiYuan-maintained dependencies in `siyuan-note/siyuan`. Implement and test changes in the dependency repository and link commits or PRs back. Obtain authorization before moving an issue.
- Use English issue and PR titles. Give PRs plain titles describing the final change. Describe bug symptoms objectively. Prefer `Improve ...` for improvements and `Support ...` for new capabilities. Start maintainers' SiYuan issue bodies with a Chinese title followed by task-specific Chinese prose covering the problem, evidence, compatibility decisions and acceptance criteria. When renaming an issue, prepend the previous title and a blank line to the body.
- Reply in Chinese to Chinese discussions. Use the discussion language and Chinese for other discussions. Include relevant conclusions and evidence.
- Include labels when authorized and supported. Submission completes label-only requests. For title, body, state or base changes, read back the item and verify its identity and requested values. Verify text and whitespace after normalizing line endings. Check remote state before retrying a failed write.
- For non-ASCII writes on Windows or when encoding is uncertain, use a unique temporary UTF-8 JSON file with `gh api --method <method> "<endpoint>" --input "<path>"`. Remove it after read-back verification. Capture UTF-8 output directly with Node or Python, or handle the PowerShell 5.1 BOM. Use `--jq` for reads of one text field and trim only the final newline.

### LD246

- Use `User-Agent: SiYuan-Coding-Agent` with `ld246.com`. Get details with `GET /api/v2/article/{articleId}?p=1` from `data.article`, incrementing `p` for replies. Get Markdown with `GET /article/raw/{articleId}`.
- Create comments with `POST /api/v2/comment`, passing `articleId` and `commentContent`. Add `commentOriginalCommentId` to reply to a comment. Update your own comments with `PUT /api/v2/comment/{commentId}` and `commentContent`. Use `commentContentType: "markdown"` for Markdown and omit `commentVisible` to preserve visibility.
- Authenticate with `Authorization: token <LD_TOKEN>` from the environment. On Windows check process, user and machine scopes in order. Keep credentials out of output. Check HTTP status and JSON `code` (`0` is success), then read back changes.
