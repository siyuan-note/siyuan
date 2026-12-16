# AGENTS.md

Read the relevant [code and product conventions](#code-and-product-conventions) before running shell commands, writing scripts or changing code.

## Worktrees and Git

- Verify the repository, branch, worktree, commit and local changes. Honor pinned revisions or fetch relevant tips. Respect reservations, avoid checkout conflicts and preserve staged, unstaged and untracked work. Keep read-only tasks non-mutating.
- Base development and ordinary PRs on `dev`. Verify the task branch as the PR head. Fork contributors branch from upstream `dev` and push to their fork. Reserve `master` for [authorized releases](docs/RELEASE-VERIFICATION.zh-CN.md).
- For maintainers, authorized implementation includes review, validation, signed commit, local `dev` integration, push, remote verification and cleanup within the user's scope. PR or head-push permission covers only that action. Merge commits need separate authorization.
- Check the branch before committing. Preserve identity, signing and published history. Commit only task changes. Append full URLs for related issues or PRs to the English gitmoji subject.
- Coordinate and serialize shared writes. Re-fetch before integration, reconcile advances and prefer fast-forward. Verify the signature and destination before pushing, then check local `dev` and the pushed remote separately.
- Stop only task-owned processes. Remove unused task resources after preserving or integrating the work. Delete remote branches only if tips still match verified commits.

## Implementation and compatibility

- Check existing behavior against the user's goal. Prefer the smallest compatible solution, including existing settings, extensions or documentation. Consult the user on scope changes and consequential product or compatibility decisions. Flag material blockers.
- Follow the [development setup](.github/CONTRIBUTING.md). Build frontend and kernel outside main and user-active checkouts. Use test data, isolate mutable resources as needed and protect the developer instance and shared caches.
- Preserve access to existing encrypted data and recovery paths. Test format changes against supported older data and align the English and Chinese [compatibility policies](docs/ENCRYPTED-NOTEBOOK.md#existing-data-compatibility-policy).

## Verification

- Test the actual diff even in isolated checkouts. Match coverage to impact, expanding for shared or uncertain dependencies. Use integration or end-to-end tests across components. Maintain tests, fixtures and mocks.
- Reuse passing checks for unchanged inputs and scope. Rerun affected checks after edits, integration or destination advances.
- Run `gofmt` after Go edits.
- For docs-only changes, check the diff, accuracy, links and relevant translations.

### Frontend verification

- Never share `app/node_modules` across checkouts or temporary copies, even via symlinks or junctions. After cleanup, verify webpack still resolves in any affected checkout.
- After frontend code changes, run `pnpm run lint` in `app/` and review auto-fixes. Isolate lint if unrelated edits are at risk.
- Use `pnpm run test:focused <files>` for direct coverage and the full `pnpm test` suite for widespread or shared setup changes.
- Before `pnpm run test:affected`, review counts and dependency chains with `pnpm run test:changed --explain`. Both default to `HEAD`. For committed changes pass the same `--base <revision>` to both.
- Cover source-reading and dynamic dependencies. Verify type-only dependencies with `pnpm run typecheck`, included in lint and triggered by `test:affected` when detected.
- Open `/stage/build/desktop/` in plain browsers. An Electron User-Agent at `/` selects the Electron-only build.

## Code and product conventions

### Scripting and source style

- Match commands to the shell and working directory. Preserve UTF-8 input and output, using files if quoting or encoding is uncertain.
- Write Chinese comments wrapped at 120 characters. Explain non-obvious current behavior and cite issues only when needed. Identify historical data formats in migration and deprecation comments.
- Use semicolons, double quotes and spaces in TypeScript and JavaScript. After moving symbols, update imports and remove forwarding re-exports.

### UI, CSS and icons

- Keep `:has()` out of stylesheets for performance. Expand selector groups with commas. Use `:where()` only to reduce a single selector's specificity.
- Reuse [shared styles](app/src/assets/scss/component/) and existing menu, dialog, tooltip and drag APIs. Use checked submenu items for single choices with a parent arrow, desktop hover and mobile tap.
- Keep layout in feature CSS and control styling in shared components or modifiers. Avoid specificity overrides, inline styles and `!important` for restyling. Use theme variables for narrow exceptions and preserve theme hooks, keyboard focus and disabled states.
- Check light and dark themes, narrow layouts, large fonts and touch targets as applicable. For shared positioning, transforms, containment or overflow, check descendant frames, overlays and clipping. For settings dialogs check detail overlays, drag areas and scrollbars across widths.
- Prefer paths from `app/appearance/icons/litheness/icon.js`, then official [Lucide](https://lucide.dev/icons/) paths. Adapt only attributes and add previews to `app/appearance/icons/index.html` in matching order.
- Identify affected platforms. For shared behavior, inspect and update desktop and `app/src/mobile/` together. Verify both and their interactions.

### Configurable menus and docks

- Migrate visibility and order when renaming or reusing persisted menu `data-id` or dock keys. Resolve docks with `getDockEntryKey` in [the catalog](app/src/config/entryVisibility/catalog.ts) and use the six [dock order scopes](app/src/config/entryVisibility/dockOrder.ts).
- Update the catalog and tests with entry or mapping changes. Check type, hierarchy, label, Simple default and position. Preserve hidden entries, unavailable plugin slots and profiles without dock orders. `ignore` affects only rendering.
- Give configurable separators stable `data-id` values, type `separator` and catalog order matching declarations. Test built-in and custom ordering, migration and separators. Allow at most one separator between entries and none at either end.

### Configuration, attributes and storage

- Set defaults in constructors and fill missing values through shared normalization. Reserve `InitConf` for runtime projection and versioned migrations.
- Resolve legacy `conf.json` defaults at load time based on whether the file existed. Allow missing sections and treat sections missing the decisive field as absent.
- Use `bool` for default-false, `*bool` for default-true and `*int` for non-zero enum defaults. Preserve explicit `false` and distinguish `nil`. Use a default-true plain `bool` only when existing workspaces should keep `false`.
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
- Sync `app/src/types/` and other plugin-public TypeScript declarations or constants with Petal in the same task. Add an unreleased `petal/CHANGELOG.md` entry before committing Petal changes.
- Keep Petal's README to its title and `plugin-sample` link. Document API behavior and lifecycle in declarations and put examples in `plugin-sample`.

### API contracts

- Follow [API contracts](docs/API-CONTRACTS.md). Bind each kernel HTTP API route to a typed `kernel/apicontract/` contract via `contractHandler`. Remove both together. Never bypass typing with `any` or assertions. Preserve compatibility, response variants, authorization and encrypted notebook leases.
- Document behavior, defaults, constraints and compatibility in contract and Petal comments. Update affected English, Chinese and Japanese API reference entries. Add entries only on explicit request.
- For contracts and attribute-view capabilities, follow [generation and verification](docs/API-CONTRACTS.md#generation-and-verification), including Petal sync, frontend lint, `go test ./apicontract/...` in `kernel/` and applicable route and compatibility tests. Cover affected behavior with regression tests and verify discovery.

### Source headers

Follow [the header definitions and scope](scripts/license-header.mjs) for adding and removing SiYuan headers. Preserve third-party licenses and separate Go build constraints with blank lines. Run `node scripts/check-license-headers.mjs` before committing header changes.

## Language, guides and changelogs

### Localization and writing

- Use complete phrase keys and one translatable template per composed phrase. Translate UI text and punctuation together. Verify word order, spacing, punctuation and placeholders in every locale.
- In `app/appearance/langs/*.json`, follow `en.json`. Add keys at the top of each object, append `_kernel` entries with the next numeric key and indent with one tab per level. Translate all locales and run `python scripts/check-lang-keys.py`.
- Preserve `_kernel` Go argument positions, format verbs and literal `%%` from `en.json`. When reordering arguments, use explicit indexes like `%[4]s` and `%[3]d`.
- Use locale-appropriate punctuation and three ASCII periods for ellipses. Omit final periods and their equivalents in setting descriptions and user-facing errors. Keep punctuation between sentences. Use `ld246.com` in `zh-CN.json` and `liuyun.io` in other locales.
- In every locale, start switch descriptions with localized “when enabled” (`启用后` in Simplified Chinese, `啟用後` in Traditional Chinese) followed directly by the effect without a comma.
- In Traditional Chinese use `區塊`, `個區塊`, `區塊引用` and `引述區塊`. Preserve unrelated terms such as `分塊` and `覈取方塊`.
- Separate navigation levels with ` - `. Keep Markdown paragraphs, list items and table rows on single lines. Preserve relevant warnings and place instructions by their control or guide section. See the [documentation index and writing conventions](docs/README.md) for developer docs.

### Bundled guides

- For feature changes, update guides only for outdated instructions or new workflows needing explanation. When editing, enumerate `app/guide/` and align English, Simplified Chinese, Traditional Chinese, Japanese and Russian using [`Constants.HELP_PATH`](app/src/constants.ts).
- Explain tasks plainly in the relevant section's tone. Include prerequisites, non-obvious steps, limitations and relevant platform differences. Preserve warnings about irreversible actions and data loss. Skip obvious details, implementation notes and changelog prose.
- Follow the [`.sy` format](docs/SY-FORMAT.md). Preserve existing IDs, give new blocks fresh IDs and validate edited JSON.
- Omit final periods from list items. Punctuate prose, headings, labels, standalone links and technical syntax naturally.
- Use one `NodeTextMark` with `TextMarkType: "kbd"` per UI path level and `NodeText` for separators. Separate paths from prose with one ASCII space except at block boundaries, after full-width punctuation or before punctuation.

### Changelogs

Generate issue and PR lists with tooling and align unreleased prose with the code. Revise released notes only on explicit request, updating translations and published copies together.

## External communication

Use the user's language in chat. Make published messages stand alone with verified links and references.

### GitHub

- Security reviews and vulnerability reports must follow the scope, exclusions, exceptions, and disclosure process in the [security policy](.github/SECURITY.md).
- Use `gh` or `gh api` for GitHub operations. Exclude GitHub connectors. Verify issue and PR destinations independently. Follow other repositories' own templates. Fork contributors use the [issue forms](.github/ISSUE_TEMPLATE), choosing Feature Request for documentation or workflow suggestions.
- File issues for SiYuan-maintained dependencies in `siyuan-note/siyuan`. Implement and test changes in the dependency repository and link commits or PRs back. Obtain authorization before moving an issue.
- Use plain English issue and PR titles. State bug symptoms objectively. Describe the final change in PR titles. Prefer `Improve ...` for improvements and `Support ...` for new capabilities.
- For SiYuan maintainer issues, write a Chinese body starting with a Chinese title. Cover the problem, evidence, compatibility decisions and acceptance criteria. When renaming an issue, prepend its old title and a blank line to the body.
- Reply in Chinese and the discussion language if different. Put English first in English–Chinese replies. Include relevant conclusions and evidence.
- Include authorized labels where supported. Submission completes label-only requests. For title, body, state or base changes, read back and verify identity and requested values. Compare text including whitespace after normalizing line endings. Check remote state before retrying failed writes.
- For non-ASCII writes on Windows or when encoding is uncertain, pass a unique temporary UTF-8 JSON file to `gh api --method <method> "<endpoint>" --input "<path>"`. Remove it after read-back verification.
- Capture UTF-8 output directly with Node or Python, or handle the PowerShell 5.1 BOM. For single text fields use `--jq` and trim only the final newline.

### LD246

- Send `User-Agent: SiYuan-Coding-Agent` to `ld246.com`. Read `data.article` from `GET /api/v2/article/{articleId}?p=1`, incrementing `p` for replies. Fetch Markdown via `GET /article/raw/{articleId}`.
- Upload screenshots via authenticated `POST /upload/editor` using `multipart/form-data`. Repeat the `file[]` field for each file. Check `data.errFiles` and match each original filename to its URL in `data.succMap`. Embed verified URLs in Markdown comments as `![description](URL)`. After posting or editing, verify that the images load without sending credentials to the image host.
- Create comments via `POST /api/v2/comment` with `articleId` and `commentContent`. Add `commentOriginalCommentId` for replies. Edit your own comments via `PUT /api/v2/comment/{commentId}` with `commentContent`. For Markdown set `commentContentType: "markdown"`. Omit `commentVisible` to preserve visibility.
- Authenticate with `Authorization: token <LD_TOKEN>` from the environment. On Windows check process, user and machine scopes in order. Never output credentials. Verify HTTP status and JSON `code` (`0` means success), then read back changes.
