# AGENTS.md

Read the relevant [code and product conventions](#code-and-product-conventions) before running shell commands, writing scripts or changing code.

## Worktrees and Git

- Verify the repository, branch, worktree, commit and local changes. Fetch relevant branch tips or honor pinned revisions. Choose a conflict-free checkout, respect reservations and coordinate writes. Preserve staged, unstaged and untracked work. Keep read-only tasks non-mutating.
- Base development and ordinary PRs on `dev`. Verify the task branch as the PR head. Fork contributors branch from upstream `dev` and push to their fork. Reserve `master` for [authorized releases](docs/RELEASE-VERIFICATION.zh-CN.md).
- For maintainers, authorized implementation includes review, validation, signed commit, local `dev` integration, push, remote verification and cleanup within the user's scope. PR or head-push permission covers only that action. Merge commits need separate authorization.
- Check the branch before committing and the signature and destination before pushing. Preserve identity, signing and published history. Commit only task changes. Use an English gitmoji subject and append the full URL of any related issue or PR.
- Serialize shared updates. Re-fetch before integration, reconcile advances and prefer fast-forward. Verify local `dev` and the pushed remote separately.
- Stop only task-owned processes. Remove unused task resources once their work is integrated or preserved. Delete remote branches only if their tips still match the verified commits.

## Implementation and compatibility

- Check existing behavior against the user's goal. Prefer the smallest compatible solution, including existing settings, extensions or documentation. Consult the user on scope changes and consequential product or compatibility decisions. Flag material blockers.
- Follow the [development setup](.github/CONTRIBUTING.md). Isolate frontend builds and kernel compilation from main and user-active checkouts. Use test data, isolate mutable resources as needed and protect the developer instance and shared caches.
- Preserve access to existing encrypted data and recovery paths. Test format changes against supported older data and align the English and Chinese [compatibility policies](docs/ENCRYPTED-NOTEBOOK.md#existing-data-compatibility-policy).

## Verification

- Test the actual diff, including in isolated checkouts. Choose tests by impact and broaden coverage for shared or uncertain dependencies. Use integration or end-to-end tests across components. Keep tests, fixtures and mocks current.
- Reuse passing checks for unchanged inputs and scope. Rerun affected checks after edits, integration or destination advances.
- Run `gofmt` after Go edits. For documentation-only changes check accuracy, links, relevant language counterparts and the diff.

### Frontend verification

- Never share `app/node_modules` across checkouts or temporary copies, even via symlinks or junctions. After cleanup, verify webpack still resolves in any affected checkout.
- After frontend code changes run `pnpm run lint` in `app/` and review its auto-fixes. Isolate lint if unrelated edits are at risk.
- Use `pnpm run test:focused <files>` for direct coverage. Before `pnpm run test:affected`, review counts and dependency chains with `pnpm run test:changed --explain`. Both default to `HEAD`. Use the same `--base <revision>` for committed changes.
- Cover source-reading and dynamic dependencies. Verify type-only dependencies with `pnpm run typecheck`, included in lint and triggered by `test:affected` when detected. For widespread or shared setup changes use `pnpm test`, which always runs the full suite.
- Open `/stage/build/desktop/` in plain browsers. An Electron User-Agent at `/` selects the Electron-only build.

## Code and product conventions

### Scripting and source style

- Use commands suited to the active shell and working directory. Preserve UTF-8 input and output, using files when shell quoting or encoding is uncertain.
- Write Chinese comments wrapped at 120 characters. Explain non-obvious current behavior and cite issues only when needed. Identify historical data formats in migration and deprecation comments.
- Use semicolons, double quotes and spaces in TypeScript and JavaScript. After moving symbols, update imports and remove forwarding re-exports.

### UI, CSS and icons

- Keep `:has()` out of stylesheets for performance. Expand selector groups with commas. Use `:where()` only to reduce a single selector's specificity.
- Reuse [shared styles](app/src/assets/scss/component/) and existing menu, dialog, tooltip and drag APIs. Use checked submenu items for single choices with a parent arrow, desktop hover and mobile tap.
- Keep layout in feature CSS and control styling in shared components or modifiers. Avoid specificity overrides, inline styles and `!important` for restyling. Use theme variables for narrow exceptions and preserve theme hooks, keyboard focus and disabled states.
- Check light and dark themes, narrow layouts, large fonts and touch targets as applicable. For shared positioning, transforms, containment or overflow, check descendant frames, overlays and clipping. For settings dialogs check detail overlays, drag areas and scrollbars across widths.
- Prefer paths from `app/appearance/icons/litheness/icon.js`, then official [Lucide](https://lucide.dev/icons/) paths. Adapt only attributes and add previews to `app/appearance/icons/index.html` in matching order.
- Check which platforms a change affects. For shared behavior, inspect and update `app/src/mobile/` alongside desktop and verify both implementations and their interactions.

### Configurable menus and docks

- Migrate visibility and order when renaming or reusing persisted menu `data-id` or dock keys. Resolve docks with `getDockEntryKey` in [the catalog](app/src/config/entryVisibility/catalog.ts) and use the six [dock order scopes](app/src/config/entryVisibility/dockOrder.ts).
- Update the catalog and tests with entry or mapping changes. Check type, hierarchy, label, Simple default and position. Preserve hidden entries, unavailable plugin slots and profiles without dock orders. `ignore` affects only rendering.
- Give configurable separators stable `data-id` values, type `separator` and catalog order matching declarations. Test built-in and custom ordering, migration and separators. Allow at most one separator between entries and none at either end.

### Configuration, attributes and storage

- Set defaults in constructors and fill missing values through shared normalization. Reserve `InitConf` for runtime projection and versioned migrations.
- Old `conf.json` sections may be absent. Use `bool` for default-false, `*bool` for default-true and `*int` for non-zero enum defaults. Preserve explicit `false` and distinguish `nil`. A default-true plain `bool` is appropriate only when existing workspaces should keep `false`.
- Resolve legacy defaults at load time using whether the file existed. Treat sections missing the decisive field as absent.
- For `POST /api/setting/set<Section>`, declare `Merge` on `SettingWrite`. Omission keeps current values and `null` restores constructor defaults. Use `*bool` in requests and responses where `null` matters.
- Use `data-` for DOM attributes and `custom-sy-` for built-in persisted notebook, document and block attributes. Preserve persisted names during DOM renames. Group constants in `app/src/constants.ts`.
- Default user settings and preferences to namespaced `conf.json` with kernel normalization and `createConfigNamespaceApi().patch`. Use `local.json` for growing ID maps, session state, usage or reading history and plugin runtime data. Neither syncs. Config export includes `conf.json`.
- Read `window.siyuan.storage` and persist changes with `setStorageVal` in [compatibility.ts](app/src/protyle/util/compatibility.ts). Never use `localStorage` directly or rely on browser storage events.

### Platform identification

- Use `applyPlatformClasses()` for frontend OS classes. Reserve `body--win32` and `body--win32-browser` for existing third-party themes.
- Use root `data-frontend` for UI form in CSS. Reserve `data-backend` for third-party JavaScript. Identify the frontend OS independently of the kernel host.

### Generated artifacts and companion repositories

- Regenerate artifacts from source, including bundled binaries, build outputs and generated declarations. Build `lute.min.js` with GopherJS in the verified `88250/lute` checkout and copy it to `app/stage/protyle/js/lute/`.
- Verify companion repositories, paths, branches, baselines and local changes under their own rules. Get authorization before creating or downloading missing checkouts. Complete independent work when blocked.
- Exclude temporary `kernel/go.mod` replacements for local testing from commits. Preserve permanent replacements.
- Sync `app/src/types/` and other plugin-public TypeScript declarations or constants with Petal in the same task. Add an unreleased `petal/CHANGELOG.md` entry before committing Petal changes. Keep Petal's README to its title and `plugin-sample` link, API behavior and lifecycle in declarations and examples in `plugin-sample`.

### API contracts

- Follow [API contracts](docs/API-CONTRACTS.md). Bind each kernel HTTP API route to a typed `kernel/apicontract/` contract via `contractHandler`. Remove both together. Never bypass typing with `any` or assertions. Preserve compatibility, response variants, authorization and encrypted notebook leases with regressions.
- Document behavior, defaults, constraints and compatibility in contract and Petal comments. Update affected existing entries in the English, Chinese and Japanese API references. Add new entries only on explicit request.
- For contracts and attribute-view capabilities, follow [generation and verification](docs/API-CONTRACTS.md#generation-and-verification), including Petal synchronization, frontend lint, `go test ./apicontract/...` in `kernel/` and applicable route and compatibility tests. Ensure test discovery covers regressions.

### Source headers

Follow [the header definitions and scope](scripts/license-header.mjs) for adding and removing SiYuan headers. Preserve third-party licenses and separate Go build constraints with blank lines. Run `node scripts/check-license-headers.mjs` before committing header changes.

## Language, guides and changelogs

### Localization and writing

- Use complete phrase keys and a single translatable template for composed phrases. Verify word order, spacing, punctuation and placeholders in every locale. Add keys at the top of each `app/appearance/langs/*.json` object using `en.json` as the reference. Append `_kernel` entries with the next numeric key. Use one tab per indent level, translate every locale and run `python scripts/check-lang-keys.py`.
- Preserve `_kernel` Go format argument positions and verbs from `en.json`. Use explicit indexes like `%[4]s` and `%[3]d` when reordering arguments and retain literal `%%`.
- Put UI text and punctuation in translations. Use locale-appropriate punctuation and three ASCII periods for ellipses. Omit final periods and their locale equivalents in setting descriptions and user-facing errors. Keep punctuation between sentences. In locale files use `ld246.com` for `zh-CN.json` and `liuyun.io` elsewhere.
- Start switch descriptions in every locale with the localized equivalent of “when enabled” followed directly by the effect, without a comma. Use `启用后` in Simplified Chinese and `啟用後` in Traditional Chinese.
- In Traditional Chinese use `區塊`, `個區塊`, `區塊引用` and `引述區塊`. Preserve unrelated terms such as `分塊` and `覈取方塊`.
- Separate navigation levels with ` - `. Keep Markdown paragraphs, list items and table rows on single lines. Preserve relevant warnings and place instructions by their control or guide section. See the [documentation index and writing conventions](docs/README.md) for developer docs.

### Bundled guides

- For feature changes, update guides only when instructions become inaccurate or a new workflow needs explanation. When editing, enumerate `app/guide/` and align the English, Simplified Chinese, Traditional Chinese, Japanese and Russian versions using [`Constants.HELP_PATH`](app/src/constants.ts).
- Explain the task in plain language within the relevant section. Match its tone and skip obvious interactions, implementation details and changelog-style notes.
- Keep prerequisites, non-obvious steps, limitations and platform differences that affect success. Preserve warnings about irreversible actions and data loss. Omit details users can safely infer.
- Follow the [`.sy` format](docs/SY-FORMAT.md). Preserve existing IDs, give new blocks fresh IDs and validate edited JSON.
- Punctuate guide prose naturally and omit final periods from list items. Keep natural punctuation in headings, labels, standalone links and technical syntax.
- Use one `NodeTextMark` with `TextMarkType: "kbd"` per UI path level and `NodeText` for separators. Use one ASCII space between paths and adjacent prose except at block boundaries, after full-width punctuation or before punctuation.

### Changelogs

Generate issue and PR lists with tooling and align unreleased prose with the code. Revise released notes only on explicit request, updating translations and published copies together.

## External communication

Use the user's language in chat. Make published messages stand alone with verified links and references.

### GitHub

- Security reviews and vulnerability reports must follow the scope, exclusions, exceptions, and disclosure process in the [security policy](.github/SECURITY.md).
- Use `gh` or `gh api` for GitHub operations. Exclude GitHub connectors. Verify issue and PR destinations independently. Follow other repositories' own templates. Fork contributors use the [issue forms](.github/ISSUE_TEMPLATE), choosing Feature Request for documentation or workflow suggestions.
- File issues for SiYuan-maintained dependencies in `siyuan-note/siyuan`. Implement and test changes in the dependency repository and link commits or PRs back. Obtain authorization before moving an issue.
- Use plain English for issue and PR titles. State bug symptoms objectively and describe the final change in PR titles. Prefer `Improve ...` for improvements and `Support ...` for new capabilities.
- For maintainer issues in SiYuan, start the body with a Chinese title and explain the problem, evidence, compatibility decisions and acceptance criteria in Chinese. When renaming an issue, prepend its old title and a blank line to the body.
- Reply in Chinese and include the discussion language if it differs. When replying in both English and Chinese, put English first and Chinese second. Include relevant conclusions and evidence.
- Include labels when authorized and supported. Submission completes label-only requests. For title, body, state or base changes, read back the item and verify its identity and requested values. Verify text and whitespace after normalizing line endings. Check remote state before retrying a failed write.
- For non-ASCII writes on Windows or when encoding is uncertain, use a unique temporary UTF-8 JSON file with `gh api --method <method> "<endpoint>" --input "<path>"`. Remove it after read-back verification. Capture UTF-8 output directly with Node or Python, or handle the PowerShell 5.1 BOM. Use `--jq` for reads of one text field and trim only the final newline.

### LD246

- Use `User-Agent: SiYuan-Coding-Agent` with `ld246.com`. Get details with `GET /api/v2/article/{articleId}?p=1` from `data.article`, incrementing `p` for replies. Get Markdown with `GET /article/raw/{articleId}`.
- Create comments with `POST /api/v2/comment`, passing `articleId` and `commentContent`. Add `commentOriginalCommentId` to reply to a comment. Update your own comments with `PUT /api/v2/comment/{commentId}` and `commentContent`. Use `commentContentType: "markdown"` for Markdown and omit `commentVisible` to preserve visibility.
- Authenticate with `Authorization: token <LD_TOKEN>` from the environment. On Windows check process, user and machine scopes in order. Keep credentials out of output. Check HTTP status and JSON `code` (`0` is success), then read back changes.
