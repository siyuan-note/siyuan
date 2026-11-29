# Code and product conventions

## Scripting and source style
- Confirm Bash/zsh/PowerShell before shell-specific syntax. Use separate calls with working directories for simple sequences, not chained `cd`; temporary Node/Python scripts for multi-step logic. Avoid PowerShell on Windows unless necessary
- Never pass non-ASCII text through shell pipelines, PowerShell here-strings, `python -c`, or `node -e`; create a UTF-8 file with a file-editing tool and read it instead
- **Comments:** Chinese, wrapped at 120 characters, describing current behavior, not history/comparisons (`不再创建`、`保留旧行为`). Remove comments restating statements, function summaries, or sequence/name/condition/order labels already evident in code. Put implementation details at definitions and flow reasons at calls, without repeating facts. Keep issue links only to explain a current rule. Exception: deprecated data fields/migrations must identify the older shape they read
- **TypeScript/JavaScript:** semicolons, double quotes, spaces. After moving/extracting a symbol, update all callers to import its defining module; do not retain forwarding re-exports merely to avoid updating callers

## UI, CSS and icons
- No `:has()` (performance). Expand groups to comma-separated selectors, not `:is()` (extra matching cost) or `:where()`; use `:where()` only to reduce a single selector's specificity
- Reuse existing components/markup/styles/modifiers in `app/src/assets/scss/component/` (`b3-button`, `b3-select`, `b3-text-field`, established `block__icon` buttons) and menu/dialog/tooltip/drag implementations/APIs before replacements
- Single-choice menus use checked submenu items, not selects: parent right-arrow, desktop hover/mobile tap, existing positioning/implementation
- Feature CSS controls layout (placement/widths/gaps/wrapping), not shared-control height/padding/typography/colors/borders/shadows/states; no deeper selectors, inline styles or `!important` merely to restyle controls
- Explain unmet control requirements; prefer shared extensions/modifiers. Necessary feature exceptions stay narrow, theme-variable-based, keyboard-focus/disabled-aware, retaining useful theme-hook classes. Never repurpose unrelated components (e.g. menus as forms) then cancel their styles
- Check shared controls/classes and theme overrides, light/dark, narrow layouts and large editor fonts; preserve needed layout/touch targets, not indiscriminately remove feature CSS
- Shared `position`/`transform`/`contain`/`overflow` changes need descendant-frame, overlay-coverage and clipping checks; prefer local positioning containers. Settings dialogs also need detail-overlay, top-drag-area and scrollbar checks at different widths
- Never hand-write SVG. Prefer `app/appearance/icons/litheness/icon.js`, otherwise unchanged official [Lucide](https://lucide.dev/icons/) paths, adapting only attributes (e.g. stroke width) to existing style. Add previews to `app/appearance/icons/index.html` in matching order
- Shared desktop/mobile changes inspect/update `app/src/mobile/` in the same task (menus/toolbars/dialogs/interactions/handlers); verify both implementations/shared dependencies and platform interaction. Explain desktop-only changes or missing mobile equivalents

## Configurable menus and docks
- Menu `data-id`/dock keys are persisted: rename/reuse needs same-change visibility/order migration. Resolve docks via `getDockEntryKey` (`app/src/config/entryVisibility/catalog.ts`): `data-entry-id`, then plugin-name/dock-ID mapping of plugin runtime types, then built-in `data-type`
- Add/remove/rename/move/mapping changes update catalog and tests together (type/hierarchy/label/Simple default/default position). Each configurable separator needs stable `data-id`, type `separator`, and catalog order matching declarations for built-in order/custom-profile insertion
- Align parent/child paths. Use `dockOrder.ts` six scopes, not ordinary menu siblings, for dock visibility/order/movement. Preserve placement/hidden entries/unavailable plugin slots/profiles without dock orders
- Test catalog consistency, separators, order migration and plugin slots; no leading/trailing/consecutive separators. `ignore` controls conditional rendering, not exemption from visibility/order configuration

## Configuration, attributes and storage
- Defaults belong in constructors (`NewAppearance`, `NewEditor`, `NewFileTree`, etc.); shared normalization fills missing containers/values. `InitConf` only projects runtime state and runs versioned migrations; no startup helper for one default
- Old `conf.json` lacks new fields; absent sections unmarshal to zero. Plain `bool` is default-false only (exception below); default-true uses `*bool`, non-zero enums `*int`. Initialize constructors; preserve normalization's `nil` branch and saved `false` (`FileTree.CreateDocAtTop`, `Editor.CheckBlockRef`, `Search.HanSensitive`)
- Exception: default-true plain `bool` may intentionally keep old workspaces false and new ones true (`Appearance.MenuMouseScroll`): old uses zero, new constructor
- `POST /api/setting/set<Section>` merges: omitted retains current, `null` restores defaults. Declare `Merge` on `SettingWrite`, not per-field preservation; decode from constructor defaults, never zeroing `null`. Keep request/response `*bool` where wire `null` matters despite persisted plain `bool` (`apicontract.SettingFileTree`)
- Resolve non-zero legacy defaults (`OCR.Auto`) in the load path knowing whether `conf.json` existed, not globals used by constructors/normalizers; a segment missing its decisive field counts as missing
- DOM/UI attributes: `data-`, no extra `sy` (`data-ui-density`); built-in persisted notebook/document/block attributes: `custom-sy-`. Preserve persisted names/compatibility during DOM renames. Constants go beside related `Constants` in `app/src/constants.ts`, not feature modules
- Never use browser `localStorage` directly (including `window`/`globalThis`). New user-facing settings/reader/panel preferences default to namespaced `conf.json`, kernel normalization and `createConfigNamespaceApi().patch` writes
- `local.json` is for growing document/view/transaction-ID maps, transient/session state (scroll/dialog geometry/restored tabs), usage/reading history and plugin runtime state. Frequency is not decisive (`uiLayout` already writes frequently with silent notifications). Neither file syncs; config export includes `conf.json`
- Read `window.siyuan.storage`; update memory/persist workspace `data/storage/local.json` via `setStorageVal` (`app/src/protyle/util/compatibility.ts`), not browser `storage` events

## Platform identification
- Use `applyPlatformClasses()` (`app/src/protyle/util/compatibility.ts`) with mutually exclusive `body--mac`, `body--windows`, `body--linux`, `body--ios`, `body--android`, `body--harmony` classes. Legacy `body--win32`/`body--win32-browser` serve existing third-party themes only; no new consumers
- Never infer frontend platform from kernel host/container or `data-backend`. Root `data-frontend` is UI form (`desktop`, `desktop-window`, `mobile`, `browser-desktop`, `browser-mobile`) for built-in/theme CSS; `data-backend` is third-party-JS-only, never built-in CSS

## API contracts
- Read and follow [docs/API-CONTRACTS.md](API-CONTRACTS.md), including [generation and verification](API-CONTRACTS.md#generation-and-verification). Every kernel HTTP API route needs a typed `kernel/apicontract/` contract bound by `contractHandler`; delete registration and contract together. No `any`/assertion bypasses. Preserve input compatibility, response variants, authorization and encrypted-notebook leases with regressions
- Keep behavior/defaults/constraints/compatibility in contract and maintained Petal declaration comments; user instructions belong in bundled guides. API maintenance-guide changes are limited to contract mechanisms, compatibility policy, generation, test discovery/verification, or explicit requests; align translations, not routine endpoint details, summaries, results or focused commands
- New endpoints enter `docs/API.md`, `docs/API.zh-CN.md`, `docs/API.ja.md` only on explicit request; contracts/generated declarations/regressions remain mandatory. For changed existing endpoints check/update all affected entries across those files without assuming equal coverage. These scope limits override broader guide instructions
- After verifying Petal under cross-repo rules, run `pnpm run api:generate --petal ../../petal` and `pnpm run api:check --petal ../../petal` in `app/`. The example is relative to the generator's `kernel/` directory and assumes sibling Petal; substitute its verified path. Synchronize public Petal declarations; never hand-edit generated output
- Run frontend lint, `go test ./apicontract/...` in `kernel/`, and guide-specified applicable compatibility/route tests. Ensure CI/documented discovery covers new regressions; existing automatic/full-suite discovery needs no doc edits. Change selections/commands only if tests would be missed; report task commands/results in the response or PR

## Source headers
`kernel/**/*.go` and `app/electron/main.ts` start with these exact lines, then a blank line:
```
// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later
```
- Other-language sources have no header; remove existing ones rather than extend the convention. `//go:build` follows a blank line after the header and needs another before `package` or its constraint silently stops applying
- Exempt `kernel/plugin/encoding/` (`grafana/sobek-webapi-encoding`, Apache-2.0) and `kernel/heif/internal/h265heic/` (`roticv/h265`, MIT): retain their own licenses
- Before committing header changes, run `scripts/check-license-headers.mjs` (both directions; scopes in `scripts/license-header.mjs`); CI's check is non-blocking
