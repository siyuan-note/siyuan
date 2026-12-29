# Pre-references

[中文](PRE-BLOCK-REF.zh-CN.md)

This document defines the intended behavior and implementation requirements for pre-references. See the [request for references to future documents and daily notes](https://ld246.com/article/1797662099758).

A pre-reference lets users refer to a document that does not yet exist or shares its title with other documents. Users can specify a notebook and a title or daily note date as they write, then decide where to create the document later. Once exactly one document matches, SiYuan automatically converts every pre-reference in the group in other documents to a block reference to that document ID. There are only two states, a pre-reference and a block reference. Users do not have to reopen the sources or confirm the conversion.

## User workflow

1. In *Monday journal*, type `[[Opportunity cost` and select “Pre-reference ‘Opportunity cost’”. The paragraph shows “Opportunity cost” in a lighter color with a dotted underline. The document tree stays unchanged.
2. Select the same entry in *Economics reading notes*. Each group occupies one row in the completion menu. On desktop, hover over either occurrence to see both sources in a popover.
3. Create *Opportunity cost* in the target notebook's document tree. Once the title is committed, both pre-references become block references if no other document has that title. The new document's backlinks show the two source blocks.
4. Rename the target to *Opportunity cost and choice*. Both references still point to it. Creating another *Opportunity cost* leaves them intact.

### Inserting and managing pre-references

On desktop, in the browser, and on mobile, use the existing `[[`, `【【`, and `((` completion menus. Typing `[[Opp` offers both the typed title and existing groups such as *Opportunity cost*. Each group appears once with its target notebook. A nonzero count on the right shows how many occurrences already exist. Hover over it for details. Partial titles only retrieve suggestions. Automatic matching still requires a full match. Omit the pre-reference entry for a unique document eligible for direct linking. Preserve the default selection, order and shortcuts of existing entries.

Select contiguous plain text in one block and choose Ref on the floating toolbar, or use the default desktop shortcut `Alt+[` (`⌥[` on macOS). On mobile, tap Ref to open the bottom sheet. The picker looks up pre-references for the selection immediately. Suggestions appear after the creation actions and before existing blocks without changing the default choice. Selecting a pre-reference keeps the original text as a static anchor. For example, select “this investment”, search for “Sunk cost” and choose its pre-reference. The text still reads “this investment” and the panel lists the occurrence under “Sunk cost”. Canceling preserves the selection.

| Action | Result |
|---|---|
| Open a pre-reference without a target | The panel shows the target and notebook. Ordinary documents use the creation commands and visibility settings from the `[[` menu. Create a document, create a child document or choose a location. Duplicate locations share one entry. The child option is unavailable for another target notebook. Below these commands, review sources, reference an existing block or remove the reference |
| Open a pre-reference with several candidates | Check the candidate count and choose one document by its full path, then choose this occurrence (default), selected source blocks or the entire group. Only the selected sources option shows checkboxes. Exclude occurrences inside the target document from selection and totals. Confirm once |
| Open a pre-reference that only matches its own document | Explain that the current document is the target. Keep the pre-reference and allow retargeting or removal. Never automatically create a duplicate |
| Edit the target or anchor text | The pencil reveals the fields. Save stays disabled until something changes. Changing the target affects only this occurrence and hides actions for the old target until saved. An edited anchor is retained when directly choosing an existing block. An empty anchor restores dynamic text |
| Reference an existing block | The search starts with the target name. You can change the query. On desktop, hover over a result to preview the block. Selecting a document, heading, paragraph or list item converts only this occurrence. Ordinary content blocks do not participate in automatic matching |
| Remove a pre-reference | Keep the displayed text and remove the associated pre-reference data. Removing the last occurrence removes the group |

The editor shows only the pre-reference text. On desktop, hover over it to see the sources after the configured popover delay. The count beside Sources includes repeated occurrences in the same block, just as in the completion menu. Move into the list to scroll or click a source to open it. Moving away from both the text and the popover dismisses the list.

Click the text on desktop to open the menu below the pre-reference. The menu appears in full once the sources and available actions are ready. The menu can open above it when space is limited. Click outside or press Esc to dismiss it without changing the text. On mobile, tap the text to open a bottom sheet. Both show the occurrence count beside Sources and list the number of matching documents separately for ambiguous titles. Browsing sources shows no checkboxes. The source list shows the notebook, document path and an excerpt around the anchor. Scroll within the list when it reaches its maximum height. When browsing, paths and excerpts align with the Sources heading, with padding on both sides of the highlighted row. When selecting sources, checkboxes align with the first line of the path. Hover to preview on desktop or select a row to jump to the block. One row represents all occurrences of the same group in a block, with a count for repeated occurrences. Selecting that block applies to all of them.

Read-only content, code, formulas, embeds, and database bindings that require a real block ID do not offer insertion. Plain text, virtual references, and existing block references never participate in conversion.

### Pre-reference panel

Open the Pre-reference panel to find a concept without remembering which document mentioned it. By default, the Pre-reference icon appears below Backlinks in the right dock on desktop. Click it to open the panel. On mobile, open it from the right sidebar. Older layouts gain the missing entry in its default position while preserving saved visibility and order.

The counter next to the heading shows the number of groups in the current list and matches the Backlinks panel. A group shares a target notebook, kind and exact title or journal date. Five mentions of one target across three notes appear as one group with a count of 5. Identical titles in different target notebooks have separate rows. The panel includes only open regular notebooks with available indexes. Sources in encrypted notebooks remain accessible only inside their own unlocked notebook.

- All targets appear in one flat list. Each row shows the title or date, target notebook and occurrence count. By default, rows with more occurrences come first, with ties sorted by natural name order
- Search by title or date. Select Sort in the panel header to show the most occurrences first or sort by name in natural ascending or descending order. The list updates automatically. If it fails to load, select Retry
- On desktop, hover over a row to see sources and click a source to open it. Click the row for actions or tap it on mobile to open a bottom sheet. Create a missing document or choose its location. Journals retain their date. A unique match converts automatically. For duplicate titles, select a path and confirm
- The panel has no current occurrence. To reference an existing block, search for a target, select it and confirm the occurrence count. Only the listed source blocks in this group are included. Custom anchors are preserved. Open the original text to edit an anchor, remove one occurrence or create a child document
- Counts update after insertion, removal and conversion. Groups disappear when their last occurrence is gone. There are no bulk actions across groups

### Automatic closing

Enable automatic closing under “Settings - Editor - Bidirectional Links” to choose “When no document is found”. This preference applies only when typing the closing brackets of `[[title]]` or `【【title】】` by hand. Disabling automatic closing preserves the preference. Pasted, imported and existing bracketed text stays unchanged.

- Create a document (default) keeps the existing behavior. Try an exact title, then a case-insensitive title and then a daily note. If none matches, follow the existing creation settings
- Insert a pre-reference matches the full title in the current notebook. Insert a pre-reference if no document matches or the current document is the only match. Reference a unique other document directly. For duplicates, show paths and allow either explicit selection or a pre-reference. A failed lookup or moved caret prevents automatic insertion
- An explicit choice in the completion menu takes precedence. For a future daily note, select the pre-reference with the calendar icon. In pre-reference mode, closing `[[tomorrow]]` manually uses the literal title “tomorrow”

## Matching targets

A group consists of a target notebook, a target kind, and a target value. The target notebook ID defaults to that of the source. Users in a regular notebook may explicitly choose another regular notebook. Automatic matching only searches the designated target notebook. Moving the source or changing anchor text does not change the saved target.

### Document titles

Compare the complete plain text summary of the [document title](DOCUMENT-ADDRESSING.md) case-sensitively after trimming leading and trailing whitespace. A `/` in the title is literal. Paths, aliases, block names, anchor text, and body text are excluded from automatic matching. Manual completion retains its existing search behavior.

| Matches in the target notebook | Result |
|---|---|
| None | Keep the pre-reference without creating a document |
| One, in a different document from the source | Insert a block reference directly for a new occurrence and convert existing pre-references in the group |
| One, in the source document itself | Keep the pre-references inside that document. Convert occurrences in other documents in the same group |
| Two or more | Keep the pre-references and allow manual selection. Check again when only one candidate remains |
| Unknown | If indexes are unavailable, results incomplete, or access temporarily unavailable, preserve the marks and retry when possible |

Determine uniqueness across the entire target scope before comparing each source document ID with the target document ID. If renaming *Monday journal* to *Opportunity cost* makes it the only match, its own pre-reference stays in place and the one in *Economics reading notes* converts. If another document already has the title, both count. Excluding the current document first would incorrectly select the other one.

### Future daily notes

Use “Pre-reference” for both the completion action and the editing panel for documents and daily notes. Use the existing date parser. The date suggestion shows a calendar icon and the exact date, with “Daily Note” and the target notebook on the second line. The title suggestion shows the dashed pre-reference icon and the title as typed. The selected suggestion determines how SiYuan matches the target, even when the title and date look identical.

On 2026-12-19, typing `[[tomorrow` and choosing “Pre-reference 2026-12-20” with the calendar icon fixes the daily note date. Choosing “Pre-reference tomorrow” matches the document title “tomorrow”. The daily note shows the exact date by default. Users can set “tomorrow” as static anchor text. Midnight, device changes, and language changes never reinterpret the date.

Look up the daily note date attribute in the target notebook first. If no date matches, consult the configured daily note location and naming rules. Multiple notes for one date or an ambiguous path must leave the pre-reference intact. A matching title alone is insufficient. Apply the same uniqueness and self-reference rules. Reaching the date does not create a note. Explicit creation uses the current location and template, and must not reapply a template to an existing note.

## Automatic conversion and correction

Check the affected group when inserting or editing a pre-reference. After creation, rename, move, deletion, recovery, import, or sync, check the groups affected by both the old and new values. Wait for the title commit and the end of the batch to avoid matching a partially typed title or the first document received during sync. Include sources that are closed in the editor.

1. The kernel checks the scope and permissions, confirms exactly one target, and obtains its real document block ID. It locates sources by group in the pre-reference index and batches them by source document.
2. Read the latest source. Recheck uniqueness, notebook membership, the source revision, and each mark before writing. Skip the target itself and marks that were removed, renamed, or redirected. Reread after concurrent edits and preserve unrelated content.
3. Convert eligible marks to block references, preserving inline formatting and each anchor policy. Dynamic anchors take the current target title. Static anchors keep the user's text.
4. Save each source through a document transaction. Update both indexes and open editors after success. Regular modification times, file history, and sync rules apply to these edits.

Use the existing location picker and document creation plan. The same target notebook follows the automatic unique-match rule. Only when the plan resolves to a different regular notebook does the user see the destination and scope before creation. Default to this occurrence. Redirect the original group only when the user explicitly selects all sources. Canceling creates nothing. Stop a group redirect if the original notebook now has a candidate or the new title differs. Other groups stay unchanged.

Show a brief message after converting multiple occurrences. A single success is silent. Report the successful and pending counts separately on partial failure. “View sources” opens the target’s backlinks, including earlier references. Deleting a target leaves ordinary references broken and ineligible for rebinding by title. Tag references retain the tag and revert to pre-references eligible for automatic resolution. Keep existing targets when a notebook is closed or its index is unavailable.

## Documents and indexes

### Inline mark

Each occurrence lives in the source document's [`.sy` file](SY-FORMAT.md). Reuse `NodeTextMark` with the new mark type `pre-block-ref`. Inline marks have no block ID. Omit `TextMarkBlockRefID` until the target is known. No placeholder document, placeholder block, or separate group file is needed.

In the following Chinese example, “放弃的收益” (forgone benefits) in the sentence “决策时要考虑放弃的收益” refers to the future document “机会成本” (opportunity cost). The proposed inline node is part of the paragraph's `Children` array. All IDs are illustrative.

```json
{
  "Type": "NodeTextMark",
  "TextMarkType": "pre-block-ref",
  "TextMarkPreBlockRefBox": "20250101000000-abc1234",
  "TextMarkPreBlockRefTarget": "机会成本",
  "TextMarkBlockRefSubtype": "s",
  "TextMarkTextContent": "放弃的收益"
}
```

| Field | Purpose |
|---|---|
| `TextMarkPreBlockRefBox` | New. ID of the designated target notebook |
| `TextMarkPreBlockRefKind` | New. Defaults to `document` when omitted. Store `dailyNote` for a daily note |
| `TextMarkPreBlockRefTarget` | New. Full target title or local Gregorian date in `YYYY-MM-DD` format |
| `TextMarkBlockRefSubtype` | Existing. Defaults to `d` for dynamic text. Use `s` for static text |
| `TextMarkTextContent` | Existing. Displayed text, independent of the target value |

A daily note pre-reference with the static anchor “明天” (tomorrow) uses the same structure.

```json
{
  "Type": "NodeTextMark",
  "TextMarkType": "pre-block-ref",
  "TextMarkPreBlockRefBox": "20250101000000-abc1234",
  "TextMarkPreBlockRefKind": "dailyNote",
  "TextMarkPreBlockRefTarget": "2026-12-20",
  "TextMarkBlockRefSubtype": "s",
  "TextMarkTextContent": "明天"
}
```

When “机会成本” becomes the unique target, remove all pre-reference fields and write the existing `block-ref` structure.

```json
{
  "Type": "NodeTextMark",
  "TextMarkType": "block-ref",
  "TextMarkBlockRefID": "20261219153000-xyz7890",
  "TextMarkBlockRefSubtype": "s",
  "TextMarkTextContent": "放弃的收益"
}
```

### Rebuildable index

Add a `pre_refs` table to the global `siyuan.db` for regular notebooks and to each encrypted notebook's own encrypted SQLite database. Store one row per occurrence. Rebuild this index from source documents. It does not sync separately. Never insert a row without a target ID into `refs`.

| Columns | Purpose |
|---|---|
| `id` | Index row ID. It can change on rebuild and is never written back to the document |
| `box`, `root_id`, `block_id` | Source notebook, document, and block IDs |
| `target_box`, `kind`, `target` | Target notebook ID, kind, and title or date. Normalize an omitted kind to `document` in the index |
| `content`, `subtype` | Displayed text and anchor policy for this occurrence |

Create a non-unique composite index on `(target_box, kind, target)`. Maintain source rows by `root_id`. The index locates sources. The actual marks in the document determine what to write. Preserve boundaries between occurrences in the same block even when their displayed text is identical.

For example, block A in *Monday journal* has two pre-references to *Opportunity cost*, and block B in *Economics reading notes* has one. The counter next to “Sources” shows 3 above two rows, with “× 2” on block A. After all three convert, the group has no rows in `pre_refs`. The existing `refs` index deduplicates source and target block pairs, so backlinks show two source blocks.

## Editor and interfaces

### Lute and the kernel

Lute must preserve the target, displayed text, and anchor policy of `<span data-type="pre-block-ref">` across editor BlockDOM, the syntax tree, and internal SiYuan Markdown. Current round trips for unknown marks preserve only the type and text. Adding DOM attributes alone loses the target. Cover combined formatting, adjacent marks, escaping, and copy and paste. Upgrade the frontend Lute bundle and the kernel dependency together. No separate AST node or global Markdown syntax change is required.

The frontend exposes the action in [reference completion](../app/src/protyle/hint/extend.ts). The kernel handles authorization, queries, conversion, and index maintenance. The [existing exact title lookup](../kernel/sql/encrypted_query.go), `QueryExactDocTitleIDInBox`, excludes the current document and returns a single result. It cannot establish uniqueness. Count zero, one, or multiple distinct document IDs matching the complete case-sensitive title in the target notebook. [Daily note lookup](../kernel/model/daily_note.go) must also distinguish no match, one match, ambiguity, and query failure.

### Structured writes

`POST /api/block/listPreBlockRefs` takes no body. This read-only administrator query returns `notebook`, `kind`, `value` and `count` for each group or an empty array. It reads only the ordinary notebook index and omits source content and candidates. The visible panel coalesces refreshes after index changes.

`POST /api/block/getPreBlockRef` accepts the source `notebook` and a `target` and returns candidates and sources with plain text `context` excerpts. The target notebook defaults to the source notebook. For suggestions and counts used to size the mobile sheet, pass `hints` with up to 127 `additional` targets. `related: true` adds up to six title groups containing the keyword. This mode returns only group keys, occurrence counts, match counts and unique match IDs. It skips source paths and content. Show ordinary search results first and ignore stale responses.

`POST /api/block/resolvePreBlockRef` also requires a candidate document `id` and either selected source `blockIDs` or `all: true` for the entire group. Pass `destination` to explicitly redirect an entire group to a different regular notebook. Look up the original group and recheck the new notebook, full title and ID. Daily notes and encrypted notebooks do not allow this redirect.

A source with `tag: true` is a tag pre-reference. Use `referenceKind` set to `block` for ordinary pre-references or `tag` for tag pre-references. Selecting a same-title document for tags requires `all: true` and applies to the tag group only. Omitting the kind preserves the requested source range across both kinds. Editing the text of an inline tag re-evaluates that occurrence only. Transferring its reference to a content block keeps the label and the selected block ID.

When the user explicitly selects an existing block in the panel, pass `existingBlock: true`, its ID and the confirmed source `blockIDs` to `resolvePreBlockRef`. This option excludes `all: true` and is limited to open regular notebooks. It accepts a differently titled document or a content block. Omitting the option retains candidate validation.

`POST /api/block/insertPreBlockRef` appends to the paragraph or heading specified by `id`. Send each object below as a separate request.

```json
[
  { "notebook": "20250101000000-abc1234", "id": "20250101000001-abc1234", "target": { "kind": "document", "title": "机会成本" }, "anchor": "放弃的收益" },
  { "notebook": "20250101000000-abc1234", "id": "20250101000002-abc1234", "target": { "kind": "dailyNote", "date": "2026-12-20" } }
]
```

Callers need no target block ID. An explicit anchor is static. When automatic conversion applies, write a block reference directly and process other occurrences in the group. Otherwise keep a pre-reference without implicitly creating a document. Return the actual mark type, the bound target ID if present, and the candidates the caller can access. Permission errors must not count as missing targets. Existing APIs keep their interpretation of plain brackets.

## Encrypted notebooks

The initial release supports [encrypted notebooks](ENCRYPTED-NOTEBOOK.md) without a separate switch. After unlocking, users can pre-reference documents and future daily notes, view sources, resolve ambiguity, and use automatic conversion within that notebook.

| Source and target | Scope |
|---|---|
| Same regular notebook | Default scope |
| Different regular notebooks | Only match in the explicitly selected target notebook |
| Same unlocked encrypted notebook | Query and update only that notebook's documents and encrypted index |
| Regular and encrypted notebooks, or two different encrypted notebooks | Prohibited in both directions, even when all are unlocked. Never show candidates, sources, or counts across the boundary |

A pre-reference has no target block ID. The kernel must derive the notebook ID from the actual source and validate the target notebook on write. On conversion, repeat the [boundary check](../kernel/model/transaction.go) with the real block ID. For cross-boundary marks introduced by paste, drag and drop, import, or an API, keep only the visible text in an authorized destination. Remove pre-reference attributes without retargeting to a local document of the same name. If access cannot be established, stop processing. Never fall back to the global database.

The document's encryption covers its inline marks. Target names, dates, anchor text, sources, counts, and conversion records must stay out of global plaintext indexes, logs, persistent caches, and retry queues. Encrypted content remains excluded from global search, the global graph, and publishing.

| Event | Behavior |
|---|---|
| Unlocked with complete indexes | Hold the existing notebook access lease through queries, conversion, and result delivery. Background matching must not reset the idle timer |
| Lock begins | Stop admitting tasks. Cancel or drain operations under the existing lifecycle rules. Clear candidates, source panels, and caches. No late result publication or database reopening after lock |
| Sync while locked | Sync ciphertext only. Do not read titles, unlock automatically, match, or convert |
| Unlock again | Wait for mounting and a complete index rebuild before checking remaining pre-references. Rebuilding itself must not rewrite sources. Preserve marks on failure or incomplete results |

Suppose device B creates *Medical report* in the same encrypted notebook while device A has it locked. After unlocking, A keeps any block references already converted by B. It converts remaining pre-references if the target is unique. If two documents share that title after sync, the remaining pre-references stay in place.

## Compatibility and recovery

- Do not mass-rewrite existing documents, ordinary text, or broken block references. SiYuan-format round trips must preserve pre-reference semantics. An allowed copy creates a new occurrence at the destination. Plain text copies and ordinary Markdown exports keep visible text only.
- Before enabling writes, test opening, editing, and saving with older clients and mixed versions. If an older writer loses fields, first ensure round-trip compatibility or introduce effective version protection. Preserve unsupported originals and prevent silent downgrades on save.
- For partial failures, keep the created target and completed block references. Report converted and outstanding counts. Retry only marks that still qualify. Wait for read-only or unavailable sources to become writable. Recheck uniqueness if candidates change. If two offline devices write different target IDs, follow existing sync conflict rules. A title match must never overwrite a binding.
- Retain existing ciphertext formats, authenticated reads, key management, history, backups, and snapshot recovery. Preserve existing data and recovery material. On authentication failure, corruption, or unsupported versions, refuse writes and preserve originals. Recovery and index rebuilding must not depend on plaintext copies of source files.

## Verification

| Scenario | Expected result |
|---|---|
| Select text and use Ref or its shortcut | Offer pre-references on first open. Changing the query keeps the original text and the panel counts the occurrence under the chosen target. Discard late results after dismissal, document switches or query changes |
| Start with a new layout or upgrade an older one | The icon is visible by default without opening the panel. Saved visibility and custom placement are preserved. Identical titles in different notebooks have separate rows. Filtering and sorting retain accurate group and occurrence counts. Unlocked encrypted notebooks remain excluded |
| Select an existing block in the panel | Nothing changes until confirmation. The remaining counts update and unlisted source blocks stay untouched |
| Type a partial title and receive ordinary search results first | Show both the typed title and the matching group. Late responses preserve focus and automatic matching rules |
| Hover over a pre-reference, move into the popover and then move away | The popover lists sources and the total count without moving or wrapping the text. The list stays open while scrolling and closes when the pointer leaves |
| Open a pre-reference and cancel | The desktop menu appears in full without flickering or covering the line. Canceling while it loads prevents it from opening later. Mobile retains the bottom sheet. Dismissing either leaves the text unchanged |
| Browse sources, edit the anchor and choose an existing block | No checkboxes while browsing. Preserve the new anchor and change only this occurrence |
| Choose one source block with two occurrences for an ambiguous target | Confirm two occurrences, convert both and preserve other sources |
| Create in a different regular notebook | Cancel creates nothing. Only this occurrence changes by default. Explicitly selecting all affects only the original group. A batch conversion links to the target’s backlinks |
| Three occurrences in two source documents, including two in one block | Reopening and rebuilding retain three pre-reference rows without placeholders, broken references, or backlinks. With source editors closed, creating one matching document produces three block references and two backlink source blocks |
| One source becomes the unique target, or the current document and another have the same title | In the first case retain its own marks and rows and convert the other sources. In the second keep the ambiguity without selecting the other document |
| Import two same-title documents together, then move one away | Do not convert prematurely. Convert eligible sources when only one remains. Renaming the target preserves static anchors and updates dynamic ones |
| The input can be a title or a daily note date | Both actions and panels use “Pre-reference”. Icons and the second line distinguish the suggestions. Each selection matches by title or date as appropriate |
| Midnight passes and an ordinary title coincides with a daily note date | The date stays fixed, groups remain separate, and templates are not reapplied |
| Structured writes, partial failures, and retries after disconnection | No target ID is required up front. Do not create duplicates or overwrite removed or redirected marks |
| Simultaneous unlocks, cross-boundary paste, and sync while locked | No cross-boundary lookup or reference writes. No encrypted source data in plaintext databases or logs. Discard late results and convert only eligible marks after unlocking and indexing |
| Adjacent marks, combined formatting, escaping, and older clients | Preserve target fields, occurrence counts, formatting, and anchor policies. Existing documents and encrypted history remain recoverable. Block unsupported writes |
| Automatic closing preference and existing features | A missing target creates a document by default and only a mark in pre-reference mode. Disabling automatic closing disables the shortcut. Ordinary references, virtual references, embeds, database bindings, and Markdown import retain their behavior |
