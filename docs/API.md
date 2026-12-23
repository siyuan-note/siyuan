**English**
| [中文](API.zh-CN.md)
| [日本語](API.ja.md)

Plugin resource declarations, data authorization, and publishing APIs are documented in [Plugin publishing](PLUGIN-PUBLISH.md).

* [Specification](#Specification)
    * [Parameters and return values](#Parameters-and-return-values)
    * [TypeScript contracts](#TypeScript-contracts)
    * [Behavior semantics](#Behavior-semantics)
    * [Authentication](#Authentication)
* [Notebooks](#Notebooks)
    * [List notebooks](#List-notebooks)
    * [Open a notebook](#Open-a-notebook)
    * [Close a notebook](#Close-a-notebook)
    * [Rename a notebook](#Rename-a-notebook)
    * [Create a notebook](#Create-a-notebook)
    * [Remove a notebook](#Remove-a-notebook)
    * [Get notebook configuration](#Get-notebook-configuration)
    * [Save notebook configuration](#Save-notebook-configuration)
* [Documents](#Documents)
    * [Create a document with Markdown](#Create-a-document-with-Markdown)
    * [Create a document by parent ID](#create-a-document-by-parent-id)
    * [Resolve a document path by title segments](#resolve-a-document-path-by-title-segments)
    * [Get document paths by IDs](#get-document-paths-by-ids)
    * [Rename a document](#Rename-a-document)
    * [Remove a document](#Remove-a-document)
    * [Move documents](#Move-documents)
    * [Set notebook and document sort values](#Set-notebook-and-document-sort-values)
    * [Set a document's child document sort mode](#Set-a-documents-child-document-sort-mode)
    * [Get human-readable path based on path](#Get-human-readable-path-based-on-path)
    * [Get human-readable path based on ID](#Get-human-readable-path-based-on-ID)
    * [Get storage path based on ID](#Get-storage-path-based-on-ID)
    * [Get IDs based on human-readable path](#Get-IDs-based-on-human-readable-path)
* [Assets](#Assets)
    * [Upload assets](#Upload-assets)
* [Blocks](#Blocks)
    * [Insert blocks](#Insert-blocks)
    * [Prepend blocks](#Prepend-blocks)
    * [Append blocks](#Append-blocks)
    * [Update a block](#Update-a-block)
    * [Delete a block](#Delete-a-block)
    * [Move a block](#Move-a-block)
    * [Fold a block](#Fold-a-block)
    * [Unfold a block](#Unfold-a-block)
    * [Get a block kramdown](#Get-a-block-kramdown)
    * [Get child blocks](#get-child-blocks)
    * [Transfer block ref](#transfer-block-ref)
* [Attributes](#Attributes)
    * [Set block attributes](#Set-block-attributes)
    * [Get block attributes](#Get-block-attributes)
* [Database](#Database)
    * [Render](#Render)
    * [Get](#Get)
    * [Get primary key values](#Get-primary-key-values)
    * [Search](#Search)
    * [Set a cell value](#Set-a-cell-value)
    * [Add items](#Add-items)
    * [Remove items](#Remove-items)
    * [Change layout](#Change-layout)
    * [Set grouping](#Set-grouping)
    * [Get filter and sort](#Get-filter-and-sort)
    * [Set filter](#Set-filter)
    * [Set sort](#Set-sort)
    * [Add a field](#Add-a-field)
    * [Remove a field](#Remove-a-field)
    * [Set global field sort](#Set-global-field-sort)
    * [Set per-view field sort](#Set-per-view-field-sort)
* [Search](#Search)
    * [Get saved search criteria](#Get-saved-search-criteria)
    * [Save a search criterion](#Save-a-search-criterion)
    * [Remove a search criterion](#Remove-a-search-criterion)
* [SQL](#SQL)
    * [Execute SQL query](#Execute-SQL-query)
    * [Flush transaction](#Flush-transaction)
* [Templates](#Templates)
    * [Render a template](#Render-a-template)
    * [Render Sprig](#Render-Sprig)
* [File](#File)
    * [Get file](#Get-file)
    * [Put file](#Put-file)
    * [Remove file](#Remove-file)
    * [Rename file](#Rename-file)
    * [List files](#List-files)
* [Export](#Export)
    * [Export Markdown](#Export-Markdown)
    * [Export Files and Folders](#Export-files-and-folders)
* [Conversion](#Conversion)
    * [Pandoc](#Pandoc)
* [Notification](#Notification)
    * [Push message](#Push-message)
    * [Push error message](#Push-error-message)
* [Network](#Network)
    * [Forward proxy](#Forward-proxy)
        * [JSON forward proxy](#JSON-forward-proxy)
        * [HTTP forward proxy](#HTTP-forward-proxy)
        * [WebSocket forward proxy](#WebSocket-forward-proxy)
        * [EventSource forward proxy](#EventSource-forward-proxy)
* [System](#System)
    * [Get boot progress](#Get-boot-progress)
    * [Get system version](#Get-system-version)
    * [Get the current time of the system](#Get-the-current-time-of-the-system)

---

## Specification

### Parameters and return values

* Endpoint: `http://127.0.0.1:6806`
* Unless otherwise stated, API interfaces use the POST method
* For interfaces that take JSON parameters, the parameter is a JSON string placed in the body, and the header Content-Type is `application/json`
* Return value

   ````json
   {
     "code": 0,
     "msg": "",
     "data": {}
   }
   ````

    * `code`: non-zero for exceptions
    * `msg`: an empty string under normal circumstances, an error text will be returned under abnormal conditions
    * `data`: may be `{}`, `[]` or `NULL`, depending on the interface

### TypeScript contracts

The plugin `fetchPost`, `fetchSyncPost`, and `fetchGet` declarations infer request and response types for migrated API paths from generated kernel contracts. Coverage is expanding and includes system utilities, batch block attributes, tag and bookmark operations, selected block queries, notebook listing, history search, and snapshot operations. Existing untyped endpoints and dynamic URLs remain supported. Check the response code before reading successful data from asynchronous calls, and handle nullable fields explicitly.

```typescript
import {fetchSyncPost} from "siyuan";

const response = await fetchSyncPost("/api/attr/getBlockAttrs", {id: blockID});
if (response.code === 0 && response.data) {
    const value = response.data["custom-value"];
}
```

See the [generated route declarations](../app/src/types/api/index.d.ts) for exact coverage and the [contract maintenance guide](API-CONTRACTS.md) for generation and compatibility rules. Type declarations do not validate JSON at runtime.

### Behavior semantics

* Only interfaces with dedicated interface sections in this document are public APIs. Other kernel routes and `/api/transactions` operations are internal implementations and provide no compatibility or behavioral stability guarantees unless otherwise stated
* `code: 0` means the interface reported no error while handling the request. It guarantees only the outcome explicitly documented for that interface; it does not mean that related indexes, caches, WebSocket broadcasts, or sync state have all been updated
* The meanings of omitted fields, `null`, empty objects, and empty arrays are interface-specific. Whether an object or array replaces, merges with, or partially updates existing state, and whether its order is significant, are also defined by each interface
* An interface may trim, ignore, complete, or transform input. When its documentation states that a normalized result is returned, callers should use the returned `data` as the actual accepted result
* Do not infer that an operation is read-only from its name. Persistent side effects and their scope are described by each interface when applicable
* Repeating the same request is idempotent or safe to retry only when explicitly documented. If a response is interrupted or otherwise indeterminate, read the current state before retrying whenever possible

### Authentication

View the API token in <kbd>Settings - Authentication - API token</kbd>. Use it in the request header: `Authorization: Token xxx`

## Notebooks

### List notebooks

* `/api/notebook/lsNotebooks`
* No parameters
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "notebooks": [
        {
          "id": "20210817205410-2kvfpfn", 
          "name": "Test Notebook",
          "icon": "1f41b",
          "sort": 0,
          "closed": false
        },
        {
          "id": "20210808180117-czj9bvb",
          "name": "SiYuan User Guide",
          "icon": "1f4d4",
          "sort": 1,
          "closed": false
        }
      ]
    }
  }
  ```

### Open a notebook

* `/api/notebook/openNotebook`
* Parameters

  ```json
  {
    "notebook": "20210831090520-7dvbdv0"
  }
  ```

    * `notebook`: Notebook ID
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Close a notebook

* `/api/notebook/closeNotebook`
* Parameters

  ```json
  {
    "notebook": "20210831090520-7dvbdv0"
  }
  ```

    * `notebook`: Notebook ID
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

The close endpoint validates the notebook ID without trimming whitespace. Typed request and response declarations are generated in `app/src/types/api/index.d.ts` and synchronized to `petal`.

### Rename a notebook

`name` is a plain display label. ASCII `/` remains distinct from `／` and does not create a directory. Notebook identity remains its ID.

When a notebook document exists, renaming also updates its plain title. For a rich title, returning the current notebook name is a no-op; a different name is rejected to preserve styles, images, and references. Read the complete title with `getDocTitle` using the notebook ID, then edit it through a `setDocTitle` transaction with `expectedRevision`.

* `/api/notebook/renameNotebook`
* Parameters

  ```json
  {
    "notebook": "20210831090520-7dvbdv0",
    "name": "New name for notebook"
  }
  ```

    * `notebook`: Notebook ID
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Create a notebook

`name` accepts literal ASCII `/` as part of one plain display label; it is not Markdown, rich text, or a filesystem path.

* `/api/notebook/createNotebook`
* Parameters

  ```json
  {
    "name": "Notebook name"
  }
  ```
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "notebook": {
        "id": "20220126215949-r1wvoch",
        "name": "Notebook name",
        "icon": "",
        "sort": 0,
        "closed": false
      }
    }
  }
  ```

### Remove a notebook

* `/api/notebook/removeNotebook`
* Parameters

  ```json
  {
    "notebook": "20210831090520-7dvbdv0"
  }
  ```

    * `notebook`: Notebook ID
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Get notebook configuration

Administrator responses may also include the read-only `documentCapabilities` object. It reports structured API support, supported title formats, index readiness and a capability revision. All notebooks follow structured title rules without a mode setting or migration. `literalSlash` is true only when indexes are ready. Compatibility depends on each document's source specification and title representation. Synchronization transfers document bytes without interpreting unsupported source formats. Reading, indexing, and editing still require a compatible version; snapshot restoration retains source-specification preflight checks. Existing permission filtering still applies.

* `/api/notebook/getNotebookConf`
* Parameters

  ```json
  {
    "notebook": "20210817205410-2kvfpfn"
  }
  ```

    * `notebook`: Notebook ID
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "box": "20210817205410-2kvfpfn",
      "conf": {
        "name": "Test Notebook",
        "closed": false,
        "refCreateSavePath": "",
        "createDocNameTemplate": "",
        "dailyNoteSavePath": "/daily note/{{now | date \"2006/01\"}}/{{now | date \"2006-01-02\"}}",
        "dailyNoteTemplatePath": ""
      },
      "name": "Test Notebook"
    }
  }
  ```

Administrator responses also include the optional read-only `documentCapabilities` object. `structuredPaths` advertises the ID and segment APIs; it does not grant access to closed or locked notebooks. `titleFormats` lists supported title formats, `indexState` reports readiness and `revision` identifies the capability declaration. `literalSlash` is true only when indexes are ready. Compatibility depends on each document's source specification and title representation. Synchronization transfers document bytes without interpreting unsupported source formats. Reading, indexing, and editing still require a compatible version; snapshot restoration retains source-specification preflight checks. An absent object on an older server differs from a failed request; failures must not trigger a fallback write through legacy path APIs.

### Save notebook configuration

The `name` field follows the same notebook-document title linkage and rich-title protection as `renameNotebook`. Omit it when changing other settings; a rejected rename does not save the remaining configuration changes.

* `/api/notebook/setNotebookConf`
* Parameters

  ```json
  {
    "notebook": "20210817205410-2kvfpfn",
    "conf": {
        "name": "Test Notebook",
        "closed": false,
        "refCreateSavePath": "",
        "createDocNameTemplate": "",
        "dailyNoteSavePath": "/daily note/{{now | date \"2006/01\"}}/{{now | date \"2006-01-02\"}}",
        "dailyNoteTemplatePath": ""
      }
  }
  ```

    * `notebook`: Notebook ID
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "name": "Test Notebook",
      "closed": false,
      "refCreateSavePath": "",
      "createDocNameTemplate": "",
      "dailyNoteSavePath": "/daily note/{{now | date \"2006/01\"}}/{{now | date \"2006-01-02\"}}",
      "dailyNoteTemplatePath": ""
    }
  }
  ```

## Documents

### Create a document with Markdown

Legacy string creation checks every parent prefix before writing. Slash or empty-title ancestors return `code: -1` with `data.reason: "pathAmbiguous"`. Multiple clean parents require a valid matching `parentID`; otherwise they also return `pathAmbiguous`. Unready metadata returns `indexUnavailable`. Prefer [creating a document by parent ID](#create-a-document-by-parent-id) with a separate parent identity and title.

* `/api/filetree/createDocWithMd`
* Parameters

  ```json
  {
    "notebook": "20210817205410-2kvfpfn",
    "path": "/foo/bar",
    "markdown": ""
  }
  ```

    * `notebook`: Notebook ID
    * `path`: Document path, which needs to start with `/` and separate levels with `/` (corresponds to the database `hpath` field)
        * `/` is a hierarchy separator and cannot represent a literal slash in a document title; missing parent documents are created automatically
        * For example, `/Notes/Programming in C/C++` creates a document titled `C++` under `Programming in C` under `Notes`
        * Importers should sanitize each title before joining titles into a path, for example by replacing ASCII `/` with full-width `／` (U+FF0F): `/Notes/Programming in C／C++` creates a document titled `Programming in C／C++` under `Notes`. This replacement changes the title text
    * `markdown`: GFM Markdown content
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": "20210914223645-oj2vnx2"
  }
  ```

    * `data`: Created document ID
    * If you use the same `path` to call this interface repeatedly, the existing document will not be overwritten

### Create a document by parent ID

Creates one document under an existing parent. Requires administrator access, a writable workspace, and an opened notebook with ready document metadata; encrypted notebooks must be unlocked.

* `/api/filetree/createDocByParent`
* Parameters

  ```json
  {
    "notebook": "20210817205410-2kvfpfn",
    "parentID": null,
    "id": "20261030150000-abc1234",
    "title": {
      "format": "plain",
      "text": "C/C++"
    },
    "markdown": "Hello"
  }
  ```

    * `notebook`: Destination notebook ID
    * `parentID`: Existing parent document ID in that notebook, or `null` for root; required and cannot be an empty string
    * `id`: New document ID generated and saved before sending; the SiYuan frontend can use `Lute.NewNodeID()`; replace the example ID for each new document
    * `title`: Title object; `format` must be `plain` and `text` is required; Markdown syntax is literal text and `/` is part of the title
    * `title.text`: At most 512 Unicode code points; empty text creates an empty-title marker and a display placeholder; leading/trailing whitespace, invalid characters, `.` and `..` are rejected
    * `markdown`: GFM body content; may be an empty string
    * `expectedParentRevision`: Parent version from a path query, optional; for root use `resolveDocPath`'s `data.start.revision`; a mismatch returns `planChanged`
    * `nameConditions`: Array of up to 128 `{parentID, title, expectedID}` objects, optional; all three fields are required; `parentID: null` means root; `expectedID: null` requires no same-title child, otherwise exactly one same-title child with that ID is required; conditions apply to the destination parent and its ancestors
    * `expectedTarget`: `{notebook, purpose, revision}` from a configuration-based creation plan, optional; `purpose` is `document`, `reference`, or `dailyNote`; changed configuration returns `planChanged`
    * `tags`: Comma-separated document tags, optional, default empty string; subject to notebook restrictions
    * `withMath`: Enable inline math parsing, optional, default `false`
    * `clippingHref`: Clipping source URL, optional, default empty string; recognized community article URLs enable their Markdown syntax options
    * `sorts`: Array of sibling storage paths in custom order, optional, default `[]`; cannot be combined with `sortTargetID`
    * `sortTargetID`: Sibling document ID used for relative sorting, optional; requires `sortPosition`
    * `sortPosition`: `before` or `after`, optional; requires `sortTargetID`; without sorting options, notebook creation-order settings apply
    * `docCreateTemplatePath`: Body template path, optional, default empty string; applied only when `markdown` is empty
    * `listDocTree`: Document-tree refresh flag in the creation notification, optional, default `false`
    * Only `parentID` accepts `null`; unknown fields such as `path` and `hPath` are rejected
    * Missing parents are not created automatically; invalid parent IDs, content-block IDs, and parents in other notebooks return an error
    * Existing IDs return `documentIDConflict`; same-title documents with different IDs are allowed unless a name condition prevents them
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "id": "20261030150000-abc1234",
      "document": {
        "notebook": "20210817205410-2kvfpfn",
        "id": "20261030150000-abc1234",
        "parentID": null,
        "path": "/20261030150000-abc1234.sy",
        "title": {
          "format": "plain",
          "text": "C/C++",
          "empty": false
        },
        "segments": [
          {
            "id": "20261030150000-abc1234",
            "text": "C/C++",
            "empty": false
          }
        ],
        "depth": 1,
        "displayPath": "/C/C++",
        "revision": "opaque-revision"
      }
    }
  }
  ```

    * `data.id`: Created document ID
    * `data.document`: Document metadata, also used by the path-query endpoints below
    * `data.document.parentID`: Parent document ID, or `null` at root
    * `data.document.path`: ID-based `.sy` storage path
    * `data.document.title`: Title summary; `format` is `plain` or `inline-ast`, `text` is display text, and `empty` marks an explicitly empty title
    * `data.document.segments`: Ancestor chain including the current document; each entry contains `id`, `text`, and `empty`
    * `data.document.depth`: Number of path segments
    * `data.document.displayPath`: Display path; titles may contain `/`, so it cannot be split to recover document IDs
    * `data.document.revision`: Version string for subsequent checks; use the actual returned value instead of `opaque-revision` in the example

Example parameters for creating a child under the document above:

```json
{
  "notebook": "20210817205410-2kvfpfn",
  "parentID": "20261030150000-abc1234",
  "id": "20261030150001-def5678",
  "title": {
    "format": "plain",
    "text": "Child"
  },
  "markdown": "Child content",
  "expectedParentRevision": "opaque-revision",
  "nameConditions": [
    {
      "parentID": "20261030150000-abc1234",
      "title": "Child",
      "expectedID": null
    }
  ]
}
```

Replace `expectedParentRevision` with the returned parent version. The name condition requires that `Child` does not exist. For multiple missing levels, use [path resolution](#resolve-a-document-path-by-title-segments).

* Creation failures return `code: -1`. When available, `data` describes the failed step

  ```json
  {
    "code": -1,
    "msg": "parent document changed after planning",
    "data": {
      "reason": "planChanged",
      "commitState": "none",
      "stage": "source",
      "completed": []
    }
  }
  ```

    * `data.reason`: Error reason
        * `invalidTitle`: Invalid title
        * `unsupportedTitleFormat`: Creation format is not `plain`
        * `parentUnavailable`: Parent is unavailable
        * `planChanged`: Parent version, name conditions, configuration target, or sort target changed
        * `documentIDConflict`: ID is already in use
        * `indexUnavailable`: Metadata is not ready or is inconsistent
        * `writeFailed`: Other creation, sorting, or template error
    * `data.commitState`: `none` means this call did not save the document; `committed` means the document was saved but later steps may have failed; `unknown` means persistence could not be determined
    * `data.id`: Optional ID of a document confirmed saved
    * `data.stage`: Failed phase, such as `validate`, `source`, `sort`, or `template`
    * `data.completed`: Completed phases, such as `source` and `sort`
    * Request parsing, authentication, and notebook-access errors may return only the normal error envelope

Sorting or template failure keeps the saved document. After a timeout, lost response, or `unknown` result, [query the original ID](#get-document-paths-by-ids) once metadata is ready and check the parent, title, body, and unfinished steps before retrying. A matching ID alone does not confirm that all steps succeeded; keep the original ID and avoid repeating templates or falling back to legacy writes automatically.

### Resolve a document path by title segments

Resolves titles under a specified starting location without creating documents. Requires administrator access and an opened, unlocked notebook with ready document metadata.

* `/api/filetree/resolveDocPath`
* Parameters

  ```json
  {
    "notebook": "20210817205410-2kvfpfn",
    "start": {
      "kind": "root"
    },
    "segments": [
      "Notes",
      "C/C++"
    ]
  }
  ```

    * `notebook`: Notebook ID
    * `start`: `{kind: "root"}` for root, without `id`, or `{kind: "document", id: "existing-document-id"}` for an existing document; the notebook root document ID is treated as logical root
    * `segments`: Array of 0 to 128 nonempty titles, matched exactly under each parent; `/` within a title is literal; no Unicode normalization, full-width conversion, or percent decoding is performed
    * Use a document ID as the start to address an empty-title document; an empty segment array returns the starting document or root
* Return value

  The following result assumes that `Notes` does not exist.

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "status": "missing",
      "start": {
        "notebook": "20210817205410-2kvfpfn",
        "id": null,
        "revision": "opaque-root-revision"
      },
      "resolved": null,
      "nextIndex": 0,
      "candidates": [],
      "candidatesTruncated": false,
      "nameConditions": [
        {
          "parentID": null,
          "title": "Notes",
          "expectedID": null
        }
      ]
    }
  }
  ```

    * `data.status`: `resolved`, `missing`, or `ambiguous`; all three return `code: 0`
    * `data.start`: Starting notebook, document ID (`null` for root), and version
    * `data.resolved`: Last uniquely resolved document, using the metadata structure above, or `null` at root
    * `data.nextIndex`: Zero-based missing or ambiguous segment index; equals `segments.length` when fully resolved
    * `data.candidates`: Same-title candidates for an ambiguous segment, ordered by ID, up to 128 entries; selection requires an explicit document ID
    * `data.candidatesTruncated`: Whether more candidates exist
    * `data.nameConditions`: Unique matches and the first missing name; pass these conditions when creating to check for intervening changes
    * Errors return `code: -1` and may include `data.reason`; an error does not mean that the document is missing
    * If the notebook ID is unknown in the current workspace or the notebook is closed, `data` can be `null`. Use `/api/notebook/lsNotebooks` to check whether the requested ID is present and, if so, inspect its `closed` flag

To import `/Notes/2026-10-30/Article`, use parent segments `["Notes", "2026-10-30"]` and final title `"Article"`:

1. Resolve the parent segments from root; for `ambiguous`, select the parent by ID
2. For `missing`, create `segments[nextIndex]` with `markdown: ""`; use `resolved.id` as `parentID`, or `start.id` if `resolved` is `null`; pass the corresponding version as `expectedParentRevision` and the returned `nameConditions`, and save the allocated document ID
3. After success, resolve the parent segments again and repeat until fully resolved; refresh the name conditions after each creation
4. Create `Article` under the resolved parent with its version and the final Markdown body; to require a unique final title, add `{parentID, title: "Article", expectedID: null}`, keeping the total conditions within 128

Each document is saved separately. A later failure preserves existing parents; check the failed step's outcome before continuing. The whole path is not committed or rolled back as one operation.

### Get document paths by IDs

Reads document metadata by ID. Requires administrator access and an opened, unlocked notebook with ready document metadata.

* `/api/filetree/getDocPaths`
* Parameters

  ```json
  {
    "notebook": "20210817205410-2kvfpfn",
    "ids": [
      "20261030150000-abc1234",
      "20261030150001-def5678"
    ]
  }
  ```

    * `notebook`: Notebook ID
    * `ids`: Array of 1 to 128 valid document IDs; duplicates are removed in first-occurrence order
    * `includeIcons`: Optional boolean, default `false`; `true` reads icons for the returned documents and their ancestors
* Return value

    * `data.documents`: Array of document metadata objects described in [creation results](#create-a-document-by-parent-id), in request order
    * `data.missingIDs`: IDs that are missing, belong to another notebook, or identify content blocks
    * `data.icons`: Optional map from document or ancestor ID to its raw stored icon, or an empty string when unset. Omitted unless `includeIcons` is `true`; icons do not affect path revisions. Source read failures return an error without recreating missing documents
    * Either array may be empty; unavailable or inconsistent metadata returns an error rather than a missing result
    * Each document is read consistently; the batch does not promise a single snapshot

This endpoint does not return body content. To check an uncertain creation result, locate the retained ID here, then read the body separately and verify any unfinished sorting, template, or import steps.

### Rename a document

The two rename endpoints below accept plain titles. For a rich title, returning its current plain-text summary is a no-op; a different summary is rejected to preserve the full source. Use the source-aware title transaction declared in the generated API contracts when editing rich titles.

* `/api/filetree/renameDoc`
* Parameters

  ```json
  {
    "notebook": "20210831090520-7dvbdv0",
    "path": "/20210902210113-0avi12f.sy",
    "title": "New document title"
  }
  ```

    * `notebook`: Notebook ID
    * `path`: Document path
    * `title`: New document title
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

Rename a document by `id`:

* `/api/filetree/renameDocByID`
* Parameters

  ```json
  {
    "id": "20210902210113-0avi12f",
    "title": "New document title"
  }
  ```

    * `id`: Document ID
    * `title`: New document title
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Remove a document

* `/api/filetree/removeDoc`
* Parameters

  ```json
  {
    "notebook": "20210831090520-7dvbdv0",
    "path": "/20210902210113-0avi12f.sy"
  }
  ```

    * `notebook`: Notebook ID
    * `path`: Document path
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

Remove a document by `id`:

* `/api/filetree/removeDocByID`
* Parameters

  ```json
  {
    "id": "20210902210113-0avi12f"
  }
  ```

    * `id`: Document ID
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Move documents

Both move endpoints evaluate block collection rules for moved documents and descendants entering a watched scope. Existing database rows and field values are preserved. If collection fails after a document has moved, the endpoint returns an error and that document remains at its new location.

* `/api/filetree/moveDocs`
* Parameters

  ```json
  {
    "fromPaths": ["/20210917220056-yxtyl7i.sy"],
    "toNotebook": "20210817205410-2kvfpfn",
    "toPath": "/"
  }
  ```

    * `fromPaths`: Source paths
    * `toNotebook`: Target notebook ID
    * `toPath`: Target path
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

Move documents by `id`:

* `/api/filetree/moveDocsByID`
* Parameters

  ```json
  {
    "fromIDs": ["20210917220056-yxtyl7i"],
    "toID": "20210817205410-2kvfpfn"
  }
  ```

    * `fromIDs`: Source docs' IDs
    * `toID`: Target parent doc's ID or notebook ID
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Reorder documents relative to a sibling

* `/api/filetree/reorderDocs`
* Parameters

  ```json
  {
    "sourceIDs": ["20210917220056-yxtyl7i"],
    "targetID": "20210917220057-abcdefg",
    "position": "before"
  }
  ```

    * `sourceIDs`: Source document IDs inserted in array order
    * `targetID`: Target sibling document ID
    * `position`: `before` or `after`
    * After moving, every source document must have the same notebook and parent as the target; sorting uses the complete sibling list, including hidden and unlisted documents
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "changed": true,
      "notebook": "20210817205410-2kvfpfn",
      "parentPath": "/"
    }
  }
  ```

### Reorder notebooks relative to another notebook

* `/api/notebook/reorder`
* Parameters

  ```json
  {
    "sourceIDs": ["20210817205410-2kvfpfn"],
    "targetID": "20210817205411-abcdefg",
    "position": "after"
  }
  ```

    * `sourceIDs`: Source notebook IDs inserted in array order
    * `targetID`: Target notebook ID
    * `position`: `before` or `after`
    * Sorting uses the complete notebook list, including closed notebooks
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "changed": true
    }
  }
  ```

### Set notebook and document sort values

* `/api/filetree/setSort`
* Parameters

  ```json
  {
    "notebookSorts": [
      {
        "id": "20210817205410-2kvfpfn",
        "sort": -10
      }
    ],
    "docSorts": [
      {
        "id": "20210917220056-yxtyl7i",
        "sort": -8
      }
    ]
  }
  ```

    * `notebookSorts`: Notebook IDs and their sort values, optional
    * `docSorts`: Document IDs and their sort values, optional
    * Documents in `docSorts` must belong to opened and unlocked notebooks; notebook root document IDs are not accepted
    * At least one of `notebookSorts` and `docSorts` must be non-empty. Array order does not affect sorting; each `sort` value is stored directly
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "notebookIDs": ["20210817205410-2kvfpfn"],
      "docIDs": ["20210917220056-yxtyl7i"]
    }
  }
  ```

### Set a document's child document sort mode

* `/api/filetree/setDocSortMode`
* Parameters

  ```json
  {
    "id": "20210917220056-yxtyl7i",
    "sortMode": 4
  }
  ```

    * `id`: ID of the regular document whose child documents use this sort mode; notebook root document IDs are not accepted
    * `sortMode`: Integer from `0` through `14`; `null` clears the document's explicit setting and inherits the nearest parent document, notebook, or global document tree sort rule, in that order
    * Values: `0`/`1` file name ascending/descending; `2`/`3` update time ascending/descending; `4`/`5` natural file name ascending/descending; `6` custom; `7`/`8` reference count ascending/descending; `9`/`10` creation time ascending/descending; `11`/`12` size ascending/descending; `13`/`14` child document count ascending/descending
    * The declared sort mode is inherited by deeper descendants until another document declares its own sort mode
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "box": "20210817205410-2kvfpfn",
      "id": "20210917220056-yxtyl7i",
      "path": "/20210917220056-yxtyl7i.sy",
      "sortMode": 4,
      "effectiveSortMode": 4
    }
  }
  ```

    * `sortMode` is the explicit setting (`null` when inheriting), while `effectiveSortMode` is the actual sort mode after inheritance is resolved

### Get human-readable path based on path

* `/api/filetree/getHPathByPath`
* Parameters

  ```json
  {
    "notebook": "20210831090520-7dvbdv0",
    "path": "/20210917220500-sz588nq/20210917220056-yxtyl7i.sy"
  }
  ```

    * `notebook`: Notebook ID
    * `path`: Document path
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": "/foo/bar"
  }
  ```

### Get human-readable path based on ID

* `/api/filetree/getHPathByID`
* Parameters

  ```json
  {
    "id": "20210917220056-yxtyl7i"
  }
  ```

    * `id`: Block ID
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": "/foo/bar"
  }
  ```

### Get storage path based on ID

* `/api/filetree/getPathByID`
* Parameters

  ```json
  {
    "id": "20210808180320-fqgskfj"
  }
  ```

    * `id`: Block ID
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
    "notebook": "20210808180117-czj9bvb",
    "path": "/20200812220555-lj3enxa/20210808180320-fqgskfj.sy"
    }
  }
  ```

### Get IDs based on human-readable path

Legacy lookup checks each candidate ancestor chain. It returns all clean matches, `pathAmbiguous` for mixed clean and slash/empty-title candidates, `legacyPathUnsupported` for unsupported candidates only, and an empty array for no matches. Unready or inconsistent metadata returns `indexUnavailable`. Error candidate lists are `cleanIDs` and `unsupportedIDs` and retain access filtering. Prefer `/api/filetree/resolveDocPath` with explicit title segments.

* `/api/filetree/getIDsByHPath`
* Parameters

  ```json
  {
    "path": "/foo/bar",
    "notebook": "20210808180117-czj9bvb"
  }
  ```

    * `path`: Human-readable path
    * `notebook`: Notebook ID
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": [
        "20200813004931-q4cu8na"
    ]
  }
  ```

## Assets

### Upload assets

* `/api/asset/upload`
* The parameter is an HTTP Multipart form

    * `assetsDirPath`: The folder path where assets are stored, with the data folder as the root path, for example:
        * `"/assets/"`: workspace/data/assets/ folder
        * `"/assets/sub/"`: workspace/data/assets/sub/ folder

      Under normal circumstances, it is recommended to use the first method, which is stored in the assets folder of the
      workspace, since putting in a subdirectory has some side effects, please refer to the assets chapter of the user guide.
    * `file[]`: Uploaded file list
    * `excludeFromCleanup`: Optional form text, either `"true"` or `"false"`; omitted means false. When true, successfully uploaded or reused ordinary assets are added to the cleanup exclusion rules. Files whose exclusion rules cannot be saved are not reported as successful. This option does not support encrypted notebook assets
* Return value

  ```json
  {
    "code": 0,
    "msg": "disk full",
    "data": {
      "errFiles": ["bar.png"],
      "failedFiles": [
        {
          "index": 1,
          "name": "bar.png",
          "error": "disk full"
        }
      ],
      "succFiles": [
        {
          "index": 0,
          "name": "foo.png",
          "path": "assets/foo-20210719092549-9j5y79r.png"
        }
      ],
      "succMap": {
        "foo.png": "assets/foo-20210719092549-9j5y79r.png"
      }
    }
  }
  ```

    * `errFiles`: List of filenames with errors in upload processing
    * `failedFiles`: Files explicitly reported as failed. `index` is the file's index in `file[]`, `name` is its upload filename, and `error` is the failure message. This field may omit files that were not attempted or not reported individually; use `succFiles` when each input item must be identified unambiguously
    * `succFiles`: Successfully processed files in input order. `index` is the file's index in `file[]`, `name` is its upload filename, and `path` is the uploaded asset path. Use this field when a batch can contain duplicate filenames
    * `succMap`: Compatibility mapping for existing callers. The key is the upload filename and the value is assets/foo-id.png. However, when a batch contains duplicate filenames, only the last item with a given key remains in this map

## Blocks

Block insert, prepend, append and update operations validate block IDs throughout the submitted subtree before saving. Omitted IDs are generated by the system. Explicit IDs must match `YYYYMMDDhhmmss-xxxxxxx` (seven lowercase letters or digits after the hyphen), be unique in the input and avoid conflicts with existing blocks. An update may preserve IDs from the subtree it replaces. Invalid writes return an error without saving the change.

### Insert blocks

* `/api/block/insertBlock`
* Parameters

  ```json
  {
    "dataType": "markdown",
    "data": "foo**bar**{: style=\"color: var(--b3-font-color8);\"}baz",
    "nextID": "",
    "previousID": "20211229114650-vrek5x6",
    "parentID": ""
  }
  ```

    * `dataType`: The data type to be inserted, the value can be `markdown` or `dom`
    * `data`: Data to be inserted
    * `nextID`: The ID of the next block, used to anchor the insertion position
    * `previousID`: The ID of the previous block, used to anchor the insertion position
    * `parentID`: The ID of the parent block, used to anchor the insertion position

  `nextID`, `previousID`, and `parentID` must have at least one value, using priority: `nextID` > `previousID` >
  `parentID`
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": [
      {
        "doOperations": [
          {
            "action": "insert",
            "data": "<div data-node-id=\"20211230115020-g02dfx0\" data-node-index=\"1\" data-type=\"NodeParagraph\" class=\"p\"><div contenteditable=\"true\" spellcheck=\"false\">foo<strong style=\"color: var(--b3-font-color8);\">bar</strong>baz</div><div class=\"protyle-attr\" contenteditable=\"false\"></div></div>",
            "id": "20211230115020-g02dfx0",
            "parentID": "",
            "previousID": "20211229114650-vrek5x6",
            "retData": null
          }
        ],
        "undoOperations": null
      }
    ]
  }
  ```

    * `action.data`: DOM generated by the newly inserted block
    * `action.id`: ID of the first inserted top-level block. When inserting multiple top-level blocks, send one block per request if each ID is needed

### Prepend blocks

* `/api/block/prependBlock`
* Parameters

  ```json
  {
    "data": "foo**bar**{: style=\"color: var(--b3-font-color8);\"}baz",
    "dataType": "markdown",
    "parentID": "20220107173950-7f9m1nb"
  }
  ```

    * `dataType`: The data type to be inserted, the value can be `markdown` or `dom`
    * `data`: Data to be inserted
    * `parentID`: The ID of the parent block, used to anchor the insertion position
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": [
      {
        "doOperations": [
          {
            "action": "insert",
            "data": "<div data-node-id=\"20220108003710-hm0x9sc\" data-node-index=\"1\" data-type=\"NodeParagraph\" class=\"p\"><div contenteditable=\"true\" spellcheck=\"false\">foo<strong style=\"color: var(--b3-font-color8);\">bar</strong>baz</div><div class=\"protyle-attr\" contenteditable=\"false\"></div></div>",
            "id": "20220108003710-hm0x9sc",
            "parentID": "20220107173950-7f9m1nb",
            "previousID": "",
            "retData": null
          }
        ],
        "undoOperations": null
      }
    ]
  }
  ```

    * `action.data`: DOM generated by the newly inserted block
    * `action.id`: ID of the newly inserted block

### Append blocks

* `/api/block/appendBlock`
* Parameters

  ```json
  {
    "data": "foo**bar**{: style=\"color: var(--b3-font-color8);\"}baz",
    "dataType": "markdown",
    "parentID": "20220107173950-7f9m1nb"
  }
  ```

    * `dataType`: The data type to be inserted, the value can be `markdown` or `dom`
    * `data`: Data to be inserted
    * `parentID`: The ID of the parent block, used to anchor the insertion position
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": [
      {
        "doOperations": [
          {
            "action": "insert",
            "data": "<div data-node-id=\"20220108003642-y2wmpcv\" data-node-index=\"1\" data-type=\"NodeParagraph\" class=\"p\"><div contenteditable=\"true\" spellcheck=\"false\">foo<strong style=\"color: var(--b3-font-color8);\">bar</strong>baz</div><div class=\"protyle-attr\" contenteditable=\"false\"></div></div>",
            "id": "20220108003642-y2wmpcv",
            "parentID": "20220107173950-7f9m1nb",
            "previousID": "20220108003615-7rk41t1",
            "retData": null
          }
        ],
        "undoOperations": null
      }
    ]
  }
  ```

    * `action.data`: DOM generated by the newly inserted block
    * `action.id`: ID of the first appended top-level block. When appending multiple top-level blocks, send one block per request if each ID is needed

### Update a block

* `/api/block/updateBlock`
* Updating a content block sets its `updated` timestamp and those of its ancestors, including the document, to the current time. For the target block, this replaces any `updated` value supplied in the content.
* Parameters

  ```json
  {
    "dataType": "markdown",
    "data": "foobarbaz",
    "id": "20211230161520-querkps",
    "lockType": false
  }
  ```

    * `dataType`: The data type to be updated, the value can be `markdown` or `dom`
    * `data`: Data to be updated
    * `id`: ID of the block to be updated
    * `lockType`: Whether to reject the update when the parsed block type differs from the existing block type; invalid parent-child structures are always rejected, while an empty paragraph can be converted to any valid block type; defaults to `false`
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": [
      {
        "doOperations": [
          {
            "action": "update",
            "data": "<div data-node-id=\"20211230161520-querkps\" data-node-index=\"1\" data-type=\"NodeParagraph\" class=\"p\"><div contenteditable=\"true\" spellcheck=\"false\">foo<strong>bar</strong>baz</div><div class=\"protyle-attr\" contenteditable=\"false\"></div></div>",
            "id": "20211230161520-querkps",
            "parentID": "",
            "previousID": "",
            "retData": null
            }
          ],
        "undoOperations": null
      }
    ]
  }
  ```

    * `action.data`: DOM generated by the updated block

### Delete a block

* `/api/block/deleteBlock`
* Deleting a content block sets the `updated` timestamps of its surviving ancestors, including the document, to the current time.
* Parameters

  ```json
  {
    "id": "20211230161520-querkps"
  }
  ```

    * `id`: ID of the block to be deleted
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": [
      {
        "doOperations": [
          {
            "action": "delete",
            "data": null,
            "id": "20211230162439-vtm09qo",
            "parentID": "",
            "previousID": "",
            "retData": null
          }
        ],
       "undoOperations": null
      }
    ]
  }
  ```

### Move a block

* `/api/block/moveBlock`
* Parameters

  ```json
  {
    "id": "20230406180530-3o1rqkc",
    "previousID": "20230406152734-if5kyx6",
    "parentID": "20230404183855-woe52ko"
  }
  ```

    * `id`: Block ID to move
    * `previousID`: The ID of the previous block, used to anchor the insertion position
    * `parentID`: The ID of the parent block, used to anchor the insertion position, `previousID` and `parentID` cannot
      be empty at the same time, if they exist at the same time, `previousID` will be used first
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": [
        {
            "doOperations": [
                {
                    "action": "move",
                    "data": null,
                    "id": "20230406180530-3o1rqkc",
                    "parentID": "20230404183855-woe52ko",
                    "previousID": "20230406152734-if5kyx6",
                    "nextID": "",
                    "retData": null,
                    "srcIDs": null,
                    "name": "",
                    "type": ""
                }
            ],
            "undoOperations": null
        }
    ]
  }
  ```

### Fold a block

* `/api/block/foldBlock`
* Parameters

  ```json
  {
    "id": "20231224160424-2f5680o"
  }
  ```

    * `id`: Block ID to fold
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Unfold a block

* `/api/block/unfoldBlock`
* Parameters

  ```json
  {
    "id": "20231224160424-2f5680o"
  }
  ```

    * `id`: Block ID to unfold
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Get a block kramdown

* `/api/block/getBlockKramdown`
* Parameters

  ```json
  {
    "id": "20201225220954-dlgzk1o"
  }
  ```

    * `id`: ID of the block to be got
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "id": "20201225220954-dlgzk1o",
      "kramdown": "* {: id=\"20201225220954-e913snx\"}Create a new notebook, create a new document under the notebook\n  {: id=\"20210131161940-kfs31q6\"}\n* {: id=\"20201225220954-ygz217h\"}Enter <kbd>/</kbd> in the editor to trigger the function menu\n  {: id=\"20210131161940-eo0riwq\"}\n* {: id=\"20201225220954-875yybt\"}((20200924101200-gss5vee \"Navigate in the content block\")) and ((20200924100906-0u4zfq3 \"Window and tab\"))\n  {: id=\"20210131161940-b5uow2h\"}"
    }
  }
  ```

* Determinism: The returned Kramdown canonicalizes block-level IAL attribute ordering; the order remains stable while the block content and attributes are unchanged
* Kramdown returned to publish readers omits inaccessible descendant blocks and block and inline memo content in both `md` and `textmark` modes

### Get child blocks

* `/api/block/getChildBlocks`
* Parameters

  ```json
  {
    "id": "20230506212712-vt9ajwj"
  }
  ```

    * `id`: Parent block ID
    * The blocks below a heading are also counted as child blocks
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": [
      {
        "id": "20230512083858-mjdwkbn",
        "type": "h",
        "subType": "h1"
      },
      {
        "id": "20230513213727-thswvfd",
        "type": "s"
      },
      {
        "id": "20230513213633-9lsj4ew",
        "type": "l",
        "subType": "u"
      }
    ]
  }
  ```

### Transfer block ref

* `/api/block/transferBlockRef`
* Parameters

  ```json
  {
    "fromID": "20230612160235-mv6rrh1",
    "toID": "20230613093045-uwcomng",
    "refIDs": ["20230613092230-cpyimmd"]
  }
  ```

    * `fromID`: Def block ID
    * `toID`: Target block ID
    * `refIDs`: Ref block IDs point to def block ID, optional, if not specified, all ref block IDs will be transferred
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

## Attributes

### Set block attributes

* `/api/attr/setBlockAttrs`
* Parameters

  ```json
  {
    "id": "20210912214605-uhi5gco",
    "attrs": {
      "custom-attr1": "line1\nline2"
    }
  }
  ```

    * `id`: Block ID
    * `attrs`: Block attributes, custom attributes must be prefixed with `custom-`
    * A non-empty `title` clears the untitled marker for a plain document title. For a plain notebook document title, it also updates the notebook name
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Get block attributes

* `/api/attr/getBlockAttrs`
* Parameters

  ```json
  {
    "id": "20210912214605-uhi5gco"
  }
  ```

    * `id`: Block ID
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "custom-attr1": "line1\nline2",
      "id": "20210912214605-uhi5gco",
      "title": "PDF Annotation Demo",
      "type": "doc",
      "updated": "20210916120715"
    }
  }
  ```

When present, `data["custom-sy-tag-created"]` is a JSON string mapping complete tag names to Unix milliseconds. Each value records when the tag was added to this block. Missing entries have an unknown addition time.

## SQL

### Execute SQL query

* `/api/query/sql`
* Parameters

  ```json
  {
    "stmt": "SELECT * FROM blocks WHERE content LIKE'%content%' LIMIT 7"
  }
  ```

    * `stmt`: SQL statement
    * `mode`: Optional mode; omitted, `null`, or `""` allows one read or write statement; `"readonly"` allows one read-only `SELECT` or `WITH` query; `"multiple"` executes statements in order and returns the last statement's results

Statements without result columns, including `INSERT`, `UPDATE`, `DELETE`, and DDL, execute and return `data: []` on success. `RETURNING` preserves result rows. Validation failures return code `-1`; execution failures return code `1`. Multiple statements stop at the first failure; completed writes are not automatically rolled back. Direct SQL writes affect the derived index database and do not update source documents or maintain full-text indexes and block caches; use the block APIs to edit document content.

Without an explicit outer `LIMIT`, results default to at most `search.limit` rows (the configured search result limit). Use explicit `LIMIT` and `OFFSET` clauses to paginate, with a stable, unique ordering such as `ORDER BY hpath, id`. However, an explicit outer `LIMIT` overrides the default, including values larger than `search.limit`.

* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": [
      { "col": "val" }
    ],
    "limit": 0,
    "truncated": false
  }
  ```

On success, `data` remains an array. `limit` is the server default limit applied to this query, or `0` when the SQL supplies an explicit outer `LIMIT`; it is not the value of that explicit clause. `truncated` is `true` only when the server default limit omitted at least one result row. Exactly meeting the limit does not imply truncation. For the example above, `LIMIT 7` is explicit, so `limit` is `0` and `truncated` is `false`. These fields are omitted on errors.

Note: To ensure data security, access to this interface is prohibited in Publish Mode.

### Flush transaction

* `/api/sqlite/flushTransaction`
* No parameters
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

Block-writing APIs can return after their block-tree transaction is committed but before asynchronous SQL indexing has caught up. If a subsequent `/api/query/sql` call must observe that write, call `POST /api/sqlite/flushTransaction` after the write and wait for `code: 0` before querying SQL. For example, `getBlockKramdown` reads the block tree and can show newly written content before the SQL index does. Kramdown, DOM, and SQL columns are different representations and are not normalized plain text.

## Templates

### Render a template

* `/api/template/render`

Without a live interactive window, `httpGet` returns `interaction_required` and performs no network request. “Allow this time” authorizes the current execution's template version to access multiple public targets, including subsequent requests and redirects, and to send note content it is permitted to read to external services without gaining additional read access. Persistent permission is available only for kernel-identified file or database field template sources and content versions; it applies locally within the current workspace, not just the current target document or unlocked notebook, is not included in built-in export or sync, and can be revoked in template management or database field settings. Referenced child template files do not inherit their parent's permission. Editing, copying, or importing requires confirmation again. Background execution, published pages, and locked notebooks cannot use these permissions to bypass interaction or access checks.
* Parameters

  ```json
  {
    "id": "20220724223548-j6g0o87",
    "path": "F:\\SiYuan\\data\\templates\\foo.md",
    "mode": "editorInsert"
  }
  ```

    * `id`: The ID of the document where the rendering is called
    * `path`: Template file absolute path
    * `mode`: Optional rendering mode. Currently supports `"preview"` and `"editorInsert"` only. Preview mode produces a document tree plan without writing files; editor-insert mode produces a plan that can be confirmed and applied with the corresponding editor transaction
    * `httpConfirmToken`: Optional approval token returned by a successful preview; always-allow permission is not required. Pass it with `mode: "editorInsert"` within 30 seconds for one insertion in the same window, with unchanged template source and dependencies, target document/notebook, and actual requests. Only approvals are reused; insertion fetches fresh data. Changed or revoked context, expiry, or an already-used token returns to normal template permission checks. Closing or switching the preview, locking the notebook, or disconnecting invalidates the handoff; `/api/template/cancelHTTP` also accepts the optional `httpConfirmToken` to revoke it. This handoff does not apply to database or daily-note executions
    * When `mode` is omitted, the legacy `preview` Boolean parameter remains supported: `preview: true` is equivalent to `mode: "preview"`; otherwise the template is rendered as ordinary content and `createDocTree` is disabled
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "content": "<div data-node-id=\"20220729234848-dlgsah7\" data-node-index=\"1\" data-type=\"NodeParagraph\" class=\"p\" updated=\"20220729234840\"><div contenteditable=\"true\" spellcheck=\"false\">foo</div><div class=\"protyle-attr\" contenteditable=\"false\">​</div></div>",
      "path": "F:\\SiYuan\\data\\templates\\foo.md",
      "docTreePlan": {
        "id": "template-plan-token",
        "count": 2,
        "nodes": [
          {
            "id": "20260830150000-abc1234",
            "title": "Materials",
            "parentID": "20220724223548-j6g0o87",
            "hPath": "/Parent/Materials",
            "depth": 1
          },
          {
            "id": "20260830150001-def5678",
            "title": "Review",
            "parentID": "20260830150000-abc1234",
            "hPath": "/Parent/Materials/Review",
            "depth": 2
          }
        ]
      }
    }
  }
  ```

    * `httpConfirmToken`: Optional one-time approval token issued after a successful interactive preview; see the request field for its scope and 30-second validity
    * `docTreePlan`: Present when the template declares a child document tree with `createDocTree`
        * `id`: Empty in preview mode, which never writes files. In editor-insert mode, this is a short-lived, one-time plan token; after confirmation, submit it as the top-level `templateDocTreePlanID` field of the corresponding transaction object
        * `count`: Total number of child documents in the plan
        * `nodes`: Static descriptions of the planned documents
            * `id`: Planned document ID
            * `title`: Planned document title
            * `parentID`: Planned parent document ID
            * `hPath`: Planned human-readable document path
            * `depth`: Depth relative to the document where the template is inserted
        * A single plan can contain at most 128 documents, and its declared child document tree can be at most 16 levels deep. The resulting absolute file tree depth remains subject to the setting that controls whether sub-documents deeper than 7 levels may be created

### Save a document as a template

* `/api/template/docSaveAsTemplate`
* Parameters

  ```json
  {
    "id": "20220724223548-j6g0o87",
    "name": "Project",
    "overwrite": false,
    "databaseMode": "copy"
  }
  ```

    * `id`: Source document ID
    * `name`: Template name. The kernel sanitizes the name and adds the `.md` extension
    * `overwrite`: Whether to replace an existing template with the same name. When `false` and the template exists, the response `code` is `1`
    * `databaseMode`: Optional handling for all database blocks in the document. `copy` (the default) creates independent databases whenever the template is used and clears their block-level context filters; `reference` keeps the existing database IDs and context filters, so rendered blocks are mirrors that share data and view settings with the source databases. Rendering a reference-mode template fails if a source database is unavailable in the target document's encryption boundary
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Render Sprig

* `/api/template/renderSprig`
* Parameters

  ```json
  {
    "template": "/daily note/{{now | date \"2006/01\"}}/{{now | date \"2006-01-02\"}}"
  }
  ```
    * `template`: template content
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": "/daily note/2023/03/2023-03-24"
  }
  ```

## File

### Get file

* `/api/file/getFile`
* Publish readers can view published documents through the document API. This endpoint returns HTTP 202 with error code 403 for raw `.sy` file requests.
* Parameters

  ``json {
  "path": "/data/20210808180117-6v0mkxr/20200923234011-ieuun1p.sy"
  }
  ``
    * `path`: the file path under the workspace path
* Return value

    * Response status code `200`: File content with the original media type and an attachment disposition
    * Response status code `202`: Exception information

      ```json
      {
        "code": 404,
        "msg": "",
        "data": null
      }
      ```

        * `code`: non-zero for exceptions

            * `-1`: Parameter parsing error
            * `403`: Permission denied (file is not in the workspace)
            * `404`: Not Found (file doesn't exist)
            * `405`: Method Not Allowed (it's a directory)
            * `500`: Server Error (stat file failed / read file failed)
        * `msg`: a piece of text describing the error

### Put file

* `/api/file/putFile`

When sync retries local snapshot indexing after detecting a file change, writes to files included in sync may wait after the form has been received. Canceling a request while it waits leaves its destination untouched.

For `.sy` document paths composed of notebook and document IDs, both the incoming content and any existing document are checked. Unknown formats, invalid document sources, or slash-containing titles without the required Spec 6 declaration return `code: -1`, preserving the original file and modification time. Successful writes retain the request bytes without normalizing titles. Files ending in `.sy` inside asset or plugin directories are not parsed as documents.

An incoming title containing ASCII `/` must declare `Spec` at least `6`; otherwise the endpoint returns `code: -1` and `msg: "document title requires spec 6"` without rewriting the input. Existing lower-spec sources remain readable and can be replaced with valid versioned content.

* The parameter is an HTTP Multipart form

    * `path`: the file path under the workspace path
    * `isDir`: whether to create a folder, when `true` only create a folder, ignore `file`
    * `modTime`: last access and modification time, Unix time
    * `file`: the uploaded file
* Return value

   ```json
   {
     "code": 0,
     "msg": "",
     "data": null
   }
   ```

### Remove file

* `/api/file/removeFile`

Deletion retains canonical-path, sensitive-file and encrypted-notebook restrictions; validation failures return `code: -1`. Retired addressing-mode records do not control deletion.
* Parameters

  ```json
  {
    "path": "/data/20210808180117-6v0mkxr/20200923234011-ieuun1p.sy"
  }
  ```
    * `path`: the file path under the workspace path
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Rename file

* `/api/file/renameFile`

The complete move is checked for canonical paths and destination document-source compatibility before creating the destination directory or moving files. Validation failures return `code: -1`; existing sensitive-path and encrypted-notebook restrictions still apply.

When the destination includes `.sy` document paths composed of notebook and document IDs, all incoming documents are also checked. Unknown formats, invalid document sources, or conflicting titles return `code: -1` without creating the destination directory or moving the sources.

Incoming titles containing ASCII `/` must declare `Spec` at least `6`; otherwise the endpoint returns `code: -1` and `msg: "document title requires spec 6"`, preserving the sources and destination.

* Parameters

  ```json
  {
    "path": "/data/assets/image-20230523085812-k3o9t32.png",
    "newPath": "/data/assets/test-20230523085812-k3o9t32.png"
  }
  ```
    * `path`: the file path under the workspace path
    * `newPath`: the new file path under the workspace path
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### List files

* `/api/file/readDir`
* Parameters

  ```json
  {
    "path": "/data/20210808180117-6v0mkxr/20200923234011-ieuun1p"
  }
  ```
    * `path`: the dir path under the workspace path
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": [
      {
        "isDir": true,
        "isSymlink": false,
        "name": "20210808180303-6yi0dv5",
        "updated": 1691467624
      },
      {
        "isDir": false,
        "isSymlink": false,
        "name": "20210808180303-6yi0dv5.sy",
        "updated": 1663298365
      }
    ]
  }
  ```

## Export

### Export Markdown

* `/api/export/exportMdContent`
* Parameters

  ```json
  {
    "id": ""
  }
  ```

    * `id`: ID of the doc block to export
    * `headingNumber`: Optional boolean; `false` omits automatic heading numbers for this Markdown copy only. Omitted or `null` follows the export preference (disabled by default); `true` preserves the document's numbering without enabling numbering on a document where it is disabled
    * `preserveTaskMarkers`: Optional boolean for Markdown copying; `true` retains task markers such as `[/]` and `[-]`. Omitted, `null`, or `false` keeps standard Markdown normalization to `[X]` for nonstandard markers
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "hPath": "/Please Start Here",
      "content": "## 🍫 Content Block\n\nIn SiYuan, the only important core concept is..."
    }
  }
  ```

    * `hPath`: human-readable path
    * `content`: Markdown content, including automatic heading numbers when enabled for the document (the document setting overrides the editor default); uses the editor numbering format and preserves source-document numbers for partial exports

### Export files and folders

* `/api/export/exportResources`
* Parameters

  ```json
  {
    "paths": [
      "/conf/appearance/boot",
      "/conf/appearance/langs",
      "/conf/appearance/emojis/conf.json",
      "/conf/appearance/icons/index.html"
    ],
    "name": "zip-file-name"
  }
  ```

    * `paths`: A list of file or folder paths to be exported, the same filename/folder name will be overwritten
    * `name`: (Optional) The exported file name, which defaults to `export-YYYY-MM-DD_hh-mm-ss.zip` when not set
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "path": "temp/export/zip-file-name.zip"
    }
  }
  ```

    * `path`: The path of `*.zip` file created
        * The directory structure in `zip-file-name.zip` is as follows:
            * `zip-file-name`
                * `boot`
                * `langs`
                * `conf.json`
                * `index.html`

## Conversion

### Pandoc

* `/api/convert/pandoc`
* Working directory
    * Executing the pandoc command will set the working directory to `workspace/temp/convert/pandoc/${dir}`
    * API [`Put file`](#put-file) can be used to write the file to be converted to this directory first
    * Then call the API for conversion, and the converted file will also be written to this directory
    * Finally, call the API [`Get file`](#get-file) to get the converted file
        * Or call the API [Create a document with Markdown](#Create-a-document-with-Markdown)
        * Or call the internal API `importStdMd` to import the converted folder directly
* Parameters

  ```json
  {
    "dir": "test",
    "args": [
      "--to", "markdown_strict-raw_html",
      "foo.epub",
      "-o", "foo.md"
   ]
  }
  ```

    * `args`: Pandoc command line parameters
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
       "path": "/temp/convert/pandoc/test"
    }
  }
  ```
    * `path`: the path under the workspace

## Notification

### Push message

* `/api/notification/pushMsg`
* Parameters

  ```json
  {
    "msg": "test",
    "timeout": 7000
  }
  ```
    * `timeout`: The duration of the message display in milliseconds. This field can be omitted, the default is 7000
      milliseconds
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
        "id": "62jtmqi"
    }
  }
  ```
    * `id`: Message ID

### Push error message

* `/api/notification/pushErrMsg`
* Parameters

  ```json
  {
    "msg": "test",
    "timeout": 7000
  }
  ```
    * `timeout`: The duration of the message display in milliseconds. This field can be omitted, the default is 7000
      milliseconds
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
        "id": "qc9znut"
    }
  }
  ```
    * `id`: Message ID

## Network

### Forward proxy

#### JSON forward proxy

* `/api/network/forwardProxy`
* Parameters

  ```json
  {
    "url": "https://b3log.org/siyuan/",
    "method": "GET",
    "timeout": 7000,
    "contentType": "text/html",
    "headers": [
        {
            "Cookie": ""
        }
    ],
    "redirect": true,
    "payload": {},
    "payloadEncoding": "json",
    "responseEncoding": "text"
  }
  ```

    * `url`: URL to forward
    * `method`: HTTP method, default is `POST`
    * `timeout`: timeout in milliseconds, default is `7000`
    * `contentType`: Content-Type, default is `application/json`
    * `headers`: HTTP request header array; each key-value pair in the objects is set as a request header
    * `redirect`: Whether to follow redirects, default is `true`, following up to 2 redirects; set it to `false` to disable redirects
    * `payload`: HTTP payload, object or string
    * `payloadEncoding`: The encoding scheme used by `payload`, default is `json`; `json` sends `payload` directly, and binary payloads can use the following encoded strings

        * `json`
        * `base64` | `base64-std`
        * `base64-url`
        * `base32` | `base32-std`
        * `base32-hex`
        * `hex`
    * `responseEncoding`: The encoding scheme used by `body` in response data, default is `text`, optional values are as follows

        * `text`
        * `base64` | `base64-std`
        * `base64-url`
        * `base32` | `base32-std`
        * `base32-hex`
        * `hex`

      `text` preserves the existing behavior and converts the character set to UTF-8 when applicable. The binary encodings encode the response body before character-set conversion; existing HTTP content decoding behavior, such as gzip decompression, is unchanged.

      The response body is limited to 32 MiB after HTTP content decoding. If the limit is exceeded, the API returns error code `10` without a partial body. Therefore, use `/api/network/proxy` for large files or streaming responses.
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "body": "",
      "bodyEncoding": "text",
      "contentType": "text/html",
      "elapsed": 1976,
      "headers": {
      },
      "status": 200,
      "url": "https://b3log.org/siyuan/"
    }
  }
  ```

    * `body`: Response body
    * `bodyEncoding`: The encoding scheme used by `body`; it is consistent with the `responseEncoding` field in the request, default is `text`, optional values are as follows

        * `text`
        * `base64` | `base64-std`
        * `base64-url`
        * `base32` | `base32-std`
        * `base32-hex`
        * `hex`
    * `contentType`: Response header `Content-Type`
    * `elapsed`: Request duration in milliseconds
    * `headers`: Response headers returned by the target service
    * `status`: HTTP status code returned by the target service
    * `url`: Forwarded URL

#### HTTP forward proxy

* `/api/network/proxy`
* Request method: any HTTP method
* Query parameters

    * `u`: Required, target `http` or `https` URL encoded with Go `base64.RawURLEncoding`, which is URL-safe Base64 without `=` padding
    * `h`: Optional, request header JSON encoded in the same way; the JSON type is `map[string][]string`, for example `{"Authorization":["Bearer token"]}`
    * `t`: Optional, connection timeout in Go `time.ParseDuration` format, for example `30s` or `1500ms`
* Request body: Forwards the current request body as-is, and forwards the current request's full `Content-Type` header to the target request
* Return value: Directly returns the target service HTTP status code and response body without wrapping them in `code`, `msg`, or `data`; target response headers are returned with the `Siyuan-Proxy-` prefix, for example `Content-Type` is returned as `Siyuan-Proxy-Content-Type`

#### WebSocket forward proxy

* `/ws/network/proxy`
* Request method: `GET`
* Query parameters

    * `u`: Required, target `ws` or `wss` URL encoded with Go `base64.RawURLEncoding`
    * `h`: Optional, handshake request header JSON encoded in the same way; the JSON type is `map[string][]string`
    * `t`: Optional, handshake timeout in Go `time.ParseDuration` format, for example `30s` or `1500ms`
* Return value: Upgrades to WebSocket and then forwards messages bidirectionally; target handshake response headers are returned with the `Siyuan-Proxy-` prefix

#### EventSource forward proxy

* `/es/network/proxy`
* Request method: `GET`
* Query parameters

    * `u`: Required, target `http` or `https` URL encoded with Go `base64.RawURLEncoding`
    * `h`: Optional, request header JSON encoded in the same way; the JSON type is `map[string][]string`
    * `t`: Optional, connection timeout in Go `time.ParseDuration` format, for example `30s` or `1500ms`
* Return value: Directly streams the target service HTTP status code and response body without wrapping them in `code`, `msg`, or `data`; if the request headers do not include `Accept`, `text/event-stream` is used automatically; target response headers are returned with the `Siyuan-Proxy-` prefix

## System

### Get boot progress

* `/api/system/bootProgress`
* No parameters
* `details` contains the localized startup stage and may include work counters. It omits workspace paths and identifiers
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "details": "Finishing boot...",
      "progress": 100
    }
  }
  ```

### Get system version

* `/api/system/version`
* No parameters
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": "1.3.5"
  }
  ```

### Get the current time of the system

* `/api/system/currentTime`
* No parameters
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": 1631850968131
  }
  ```

    * `data`: Precision in milliseconds

## Database

A database (internally an "attribute view") stores structured data as fields (columns) and items (rows). Each database is identified by an `avID` and can be embedded into a document through one or more database blocks (`blockID`). A single database may contain multiple views (`viewID`) of different layout types: `table`, `list`, `gallery`, `kanban`, `calendar`, and `chart`.

The field types (`keyType`) are:

| Value        | Description                |
|--------------|----------------------------|
| `block`      | Primary key (bound block)  |
| `text`       | Text                       |
| `number`     | Number                     |
| `date`       | Date                       |
| `select`     | Single select              |
| `mSelect`    | Multi-select               |
| `url`        | URL                        |
| `email`      | Email                      |
| `phone`      | Phone                      |
| `location` | Location |
| `mAsset`     | Asset                      |
| `template`   | Template                   |
| `created`    | Creation time              |
| `updated`    | Update time                |
| `checkbox`   | Checkbox                   |
| `relation`   | Relation                   |
| `rollup`     | Rollup                     |
| `lineNumber` | Line number                |

### Render

* `/api/av/renderAttributeView`

For a calendar layout, `data.view.calendar.endDateKeyID` optionally selects a separate end field. With two distinct fields, the range uses each field’s primary date. If either is missing, the entry appears on the available date. When the end field is omitted or matches the start field, the range comes from the start cell.

Temporary filters are decoded within the request nesting and size limits. Requests that exceed the limits are rejected before rendering.

For publish readers, requests without `blockID` require at least one discoverable and accessible block containing the database. Calculations use only the rows and related values the reader is allowed to access. A target item the reader cannot access returns `itemNotFound`.

Ordinary HTTP template parsing or evaluation errors are returned in the affected field while the database remains available; cancellation, notebook locking, and execution limits still terminate rendering.

`deferHTTPTemplates` defaults to `false`. Set it to `true` to receive a first view without executing HTTP templates; `pendingHTTPTemplates` contains field IDs awaiting evaluation. Templates in the same database are deferred together. Views whose filtering, grouping, calculations, calendar, or nested layout require template results return structure without provisional rows. When only sorting requires template results, rows are returned first and their order is finalized after evaluation. Request again without this flag for final results and normal network confirmation. `preserveHTTPResults` defaults to `false`; with `automaticRefresh: true`, presentation operations such as sorting and search can reuse the current successful template snapshot even when the template reads external blocks or SQL results. Source, row-input, permission, and cache boundaries still apply; this flag alone does not override manual refresh.

* Parameters

  ```json
  {
    "id": "20240118120204-kwyzf77",
    "blockID": "20240118120201-kldj15t",
    "viewID": "",
    "page": 1,
    "pageSize": 50,
    "query": "",
    "groupPaging": {},
    "targetItemID": "",
    "targetGroupID": "",
    "createIfNotExist": true,
    "persistView": true
  }
  ```

    * `id`: Database ID
    * `blockID`: The database block that embeds this database. Used to resolve the active view, publish access, and the block-level context filter. If its `custom-sy-av-view` is missing or invalid, the first available view is used. Omit when rendering a detached database; a configured context filter requires a valid block instance
    * `viewID`: An explicit view to render. An invalid value returns an error. When omitted, the view is resolved from `blockID`, then falls back to the first available view
    * `page`: Page number, 1-based. Defaults to `1`
    * `pageSize`: Items per page. `-1` or omitted means use the view's default (`50`)
    * Optional `automaticRefresh` defaults to `false`. With an interactive template execution, `true` reuses successful in-memory row results only when their source, template and referenced inputs are unchanged. Manual refresh should omit it or use `false`. Locking a notebook or revoking template permission clears these results; this option never expands read permissions
    * `query`: Optional full-text filter for the primary-key values
    * `groupPaging`: Optional paging configuration for grouped (kanban) views
    * `targetItemID`: Optional database item ID to locate. When specified, the response includes target-location metadata
    * `targetGroupID`: Optional group hint used with `targetItemID`
    * `nested`: Optional tree-reading request for enabled sub-items in a nested table or list view. Omission preserves flat responses. `expandedIDs` controls expansion; `groupExpandedIDs` overrides it per group. `childPaging` maps `parentID` (or `groupID/parentID`) to `{page, pageSize}`; pages start at 1 and child page size is capped at 200. Root paging uses `page`/`pageSize`. The response's `view.nested` reports the actual page, root and matching-item counts; `rows[].hierarchy` identifies visible ancestry and context-only rows. Locating an item opens its ancestors and selects the necessary pages. Inaccessible ancestors are not exposed. When `views[].subItemsFilterRootsOnly` is true (default false), only top-level items determine which trees are included. Descendants count toward totals and calculations even if they fail the view filters. Only those retained nonmatching sub-items have `rows[].hierarchy.filterMismatch` set to true. The field is omitted for other rows, including context-only ancestors. Current-document filters and search still apply to individual items. Flat requests ignore this setting
    * `temporarySort`: Optional single-field sort, e.g. `{"column":"field-id","order":"DESC"}`. Omitted or `null` uses the saved rules. Overrides sorting before pagination for this request only; does not create or save the database or change the carrier view. `order` must be `ASC` or `DESC`; missing or unsupported fields fall back to saved rules. Existing `valueSource` and `dateEndpoint` options are supported
    * `relationContext`: Optional entry-detail scope: `{"sourceAvID":"source-database-id","sourceItemID":"source-item-id","relationKeyID":"relation-field-id"}`. The source field must have an enabled related-view configuration, and `id` must match its related database. `blockID`, when supplied, must be the real source database block or the source entry's bound block, not an item ID substituted for a block. An empty `blockID` is supported for detached entries. Only flat table views are supported in this mode; `nested` is rejected. An explicit `viewID` selects an existing table in the same target database; omission uses the field's configured view. Invalid or unavailable sources, fields and views return an error instead of rendering the entire target database. Published-reader requests do not support this mode
    * `temporaryFilters`: Optional additional filter rules for `relationContext`. They are combined with the selected view's saved filters using AND for this request only. The source entry's current relation membership is enforced before filtering, sorting, grouping, pagination, counts and target-item location. Candidate filters used when adding relations do not remove existing members. This render mode never persists the membership scope, temporary filters, temporary sort or view selection. Invalid temporary sorts return an error in this mode
    * `createIfNotExist`: When `true` (default), create a database with a default view if the database does not exist
    * `persistView`: Deprecated compatibility parameter. It is accepted but ignored because the database definition no longer stores a top-level current view
* Return value (real response, table layout, one row shown):

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "name": "API 测试",
      "id": "20240118120204-kwyzf77",
      "viewType": "table",
      "viewID": "20240118120204-7rnmyc1",
      "isMirror": false,
      "contextFilter": null,
      "contextFilterFields": [],
      "views": [
        {
          "id": "20240118120204-7rnmyc1",
          "icon": "",
          "name": "表格",
          "desc": "",
          "hideAttrViewName": false,
          "type": "table",
          "pageSize": 50
        }
      ],
      "view": {
        "id": "20240118120204-7rnmyc1",
        "icon": "",
        "name": "表格",
        "desc": "",
        "hideAttrViewName": false,
        "filters": [],
        "sorts": [],
        "group": null,
        "pageSize": 50,
        "showIcon": true,
        "showRelationIcon": true,
        "wrapField": false,
        "groupFolded": false,
        "groupHidden": 0,
        "columns": [
          {
            "id": "20240118120204-w6cggab",
            "name": "主键",
            "type": "block",
            "icon": "",
            "wrap": false,
            "hidden": false,
            "desc": "",
            "calc": null,
            "numberFormat": "",
            "template": "",
            "pin": false,
            "width": ""
          }
        ],
        "rows": [
          {
            "id": "20240118203831-fkfvvtx",
            "cells": [
              {
                "id": "20240118203911-xrg9obl",
                "value": {
                  "id": "20240118203911-xrg9obl",
                  "keyID": "20240118120204-w6cggab",
                  "blockID": "20240118203831-fkfvvtx",
                  "type": "block",
                  "createdAt": 1706843791000,
                  "updatedAt": 1706843791000,
                  "block": {
                    "id": "20240118203831-fkfvvtx",
                    "content": "3",
                    "created": 1706843791000,
                    "updated": 1706843791000
                  }
                },
                "valueType": "block",
                "color": "",
                "bgColor": ""
              }
            ]
          }
        ],
        "rowCount": 5
      }
    }
  }
  ```

    * `data.view`: The rendered view instance. Its shape depends on `viewType`: `table` and `list` return `columns`/`rows`/`rowCount`, while `gallery` and `kanban` return `fields`/`cards`/`cardCount`. A `chart` returns its settings in `chart`, an empty `rows` array, and optional `chartPoints` containing `{name, value}` for the full filtered result across pages. For averages, each point also includes `samples`, the count of contributing numeric values. When grouping is enabled, `groups` contains a view instance for each group, including `groupKey`/`groupValue`. `view` also includes `filters`, `sorts`, `group`, `showIcon`, `showRelationIcon`, `wrapField`, `groupFolded`, and `groupHidden`. `showIcon` controls primary-key content icons; `showRelationIcon` controls relation and rollup content icons and falls back to `showIcon` for saved layouts without that setting. Note: active filters or grouping can make the item list empty even when the total item count is greater than 0
    * `data.view.columns[]`: Each has `id`, `name`, `type`, `icon`, `wrap`, `hidden`, `desc`, `calc`, `numberFormat`, `template`, `renderTemplate`, `pin`, `width`; `select`/`mSelect` columns additionally include `options`. Gallery and kanban fields expose the same field metadata under `data.view.fields[]`
    * `data.view.columns[].renderTemplate`: Optional display template for a normal field. It changes only the displayed content; the field's stored typed value remains unchanged
    * `data.view.rows[].id`: The table row's **item ID** (`itemID`). It also equals `value.blockID` in that row's primary-key cell. For a bound row, the bound block ID is stored in `value.block.id` in the primary-key cell; these are distinct concepts and must not be assumed equal
    * `data.view.cards[].id`: The **item ID** (`itemID`) of a gallery or kanban card. When grouping is enabled, table rows or cards are in the corresponding view instances under `groups[]`
    * `data.view.rows[].cells[].value`: A `Value` object — see [Set a cell value](#Set-a-cell-value) for all value shapes. `createdAt`/`updatedAt` are int64 millisecond timestamps. When a normal field has a non-empty `renderTemplate`, its optional `renderedContent` property contains the runtime display-template result; this property is not persisted, and the original typed property continues to contain the stored value. Values under `data.view.cards[]` follow the same rule
    * `data.views`: Metadata of every view (no rows)
    * `data.isMirror`: `true` when the database block is a mirror (read-only copy) of the database
    * `data.contextFilter`: The context filter configured for this database block, or `null` when disabled. The current specification is `{ "spec": 1, "keyID": "<relation-field-ID>" }`; it filters every view to rows whose selected relation field contains the database item bound to the root document containing `blockID`, and is combined with the selected view's filters using AND. If the selected field is deleted, changed to a non-relation field, or loses its relation target, the block-level configuration is retained but renders no rows until the field is repaired, replaced, or the context filter is disabled
    * `data.contextFilterFields`: Lightweight metadata for every configured relation field in the database, independent of the selected view. Each item contains `id`, `name`, `icon`, and `targetAvID`; use this list to configure `contextFilter`. Publish read-only responses mask `contextFilter` as `null` and this list as `[]`, while the stored context filter still applies to rendered rows

### Set a database block context filter

* `/api/av/setAttrViewContextFilter`
* Parameters

  ```json
  {
    "avID": "20240118120204-kwyzf77",
    "blockID": "20240118120201-kldj15t",
    "keyID": "20240118120300-relation"
  }
  ```

    * `avID`: Database ID
    * `blockID`: ID of the concrete database block whose context filter is changed. It must be an instance of `avID`
    * `keyID`: ID of a configured relation field in the database. The filter uses fixed semantics equivalent to `Contains any item - Current document`. Pass an empty string to disable the context filter
* Return value: the normalized configuration in `data.contextFilter`, or `null` after disabling it

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "contextFilter": {
        "spec": 1,
        "keyID": "20240118120300-relation"
      }
    }
  }
  ```

### Get images in the current database view

* `/api/av/getCurrentAttrViewImages`
* Parameters

  ```json
  {
    "id": "20240118120204-kwyzf77",
    "blockID": "20240118120201-kldj15t",
    "viewID": "20240118120204-7rnmyc1",
    "query": ""
  }
  ```

    * `id`: Database ID
    * `blockID`: The database block that embeds the database. It resolves the active view, publish access, and the block-level context filter. Omit only for a detached database that does not require block context
    * `viewID`: Optional explicit view ID. When omitted, the view is resolved from `blockID`, then falls back to the first available view
    * `query`: Optional full-text filter for the primary-key values
    * `groupID`: Optional group ID. Omitted, null, or empty keeps the whole-view behavior. Otherwise only images from that group are returned in group item order followed by the view's sorting rules, without pagination. An unknown group returns an error
* Return value: an array of image asset paths from visible asset fields after applying the database block's context filter, the view's filters, and sorting

  ```json
  {
    "code": 0,
    "msg": "",
    "data": ["assets/example-20240118120201-abc1234.png"]
  }
  ```

### Get

* `/api/av/getAttributeView`
* Parameters

  ```json
  {
    "id": "20240118120204-kwyzf77"
  }
  ```

    * `id`: Database ID
    * Optional `blockID`: A real carrier block of this database. With either relation context below, it identifies a real source carrier or a block actually bound to the source database instead; the kernel derives and validates the storage boundary rather than accepting a client-selected notebook
    * Optional `relationFieldContext`: `{ "sourceAvID": "...", "relationKeyID": "..." }` discovers the actual target of a source relation field, including before its related view is enabled
    * Optional `relationDependencyContext`: `{ "relationContext": { "sourceAvID": "...", "sourceItemID": "...", "relationKeyID": "..." }, "relationKeyIDs": ["..."] }` follows one or two actual relation fields from the related table's target database for filter metadata; each hop and the final requested `id` must match
    * The two relation contexts are mutually exclusive. Both return configuration/field metadata without entry values; invalid contexts and unavailable encrypted domains fail rather than falling back to another database
* Return value (real response, trimmed — `keyValues`/`views` arrays truncated):

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "av": {
        "spec": 4,
        "id": "20240118120204-kwyzf77",
        "name": "API 测试",
        "keyValues": [
          {
            "key": {
              "id": "20240118120204-w6cggab",
              "name": "主键",
              "type": "block",
              "icon": "",
              "desc": "",
              "numberFormat": "",
              "template": ""
            },
            "values": [
              {
                "id": "20240118203911-xrg9obl",
                "keyID": "20240118120204-w6cggab",
                "blockID": "20240118203831-fkfvvtx",
                "type": "block",
                "createdAt": 1706843791000,
                "updatedAt": 1706843791000,
                "block": {
                  "id": "20240118203831-fkfvvtx",
                  "content": "3",
                  "created": 1706843791000,
                  "updated": 1706843791000
                }
              }
            ]
          }
        ],
        "keyIDs": null,
        "viewID": "20240118120204-7rnmyc1",
        "views": [
          {
            "id": "20240118120204-7rnmyc1",
            "icon": "",
            "name": "表格",
            "hideAttrViewName": false,
            "desc": "",
            "pageSize": 50,
            "type": "table",
            "table": {
              "spec": 0,
              "id": "20240118120204-grokgmm",
              "showIcon": true,
              "wrapField": false,
              "columns": [
                {
                  "id": "20240118120204-w6cggab",
                  "wrap": false,
                  "hidden": false,
                  "pin": false,
                  "width": ""
                }
              ]
            },
            "itemIds": ["20240118203818-ct041hj", "20240118203855-sqzbja0", "20240118203831-fkfvvtx", "20240118203842-kc31ovy", "20240531235026-uiap07y"],
            "groupCreated": 0,
            "groupItemIds": null,
            "groupFolded": false,
            "groupHidden": 0,
            "groupSort": 0
          }
        ]
      }
    }
  }
  ```

    * `data.av`: The full `AttributeView` definition — fields (`keyValues`), field ordering (`keyIDs`, may be `null`), and all views with their raw layout config (`table`/`list`/`gallery`/`kanban`/`calendar`/`chart`) and item ordering (`itemIds`). Optional hierarchy configuration is stored in `subItems`, with each view's display mode in `subItemsDisplay` and optional top-level filtering in `subItemsFilterRootsOnly`; groups may include `subItemsItemIds` for nested manual order, separate from flat `groupItemIds`. The compatibility `viewID` is computed as the first available view and is not persisted. Returns no rendered rows or pagination; therefore, use [Render](#Render) for computed rows

    * `data.av.automations` optionally contains database-wide rules (`spec: 1` through `12`). A `block` trigger uses `blockSource` to select notebooks/documents, block types, tags, and custom attributes; its `collect` action binds matching source blocks to this database. New scopes saved through `setAttrViewAutomations` allow at most 32 distinct notebooks/documents in total. Existing larger scopes remain readable and usable and may be retained or reduced; adding scopes while above the limit is rejected. Undo and redo preserve the original scope. Main types include every subtype; format 3 supports `h:h1` through `h:h6`, `l:u/o/t`, `i:u/o/t`, and `callout:TYPE` (case-sensitive, including custom types). Empty types impose no restriction, and multiple types use OR. Automatically created primary values may include `block.collectionRuleID`, which is maintained by the kernel. Automatic collection only adds entries. Source changes and changes to rule conditions, scope, target, or activation preserve existing rows and fields; matching again keeps the same row. Explicit cleanup checks all enabled collection rules for manual and automatic bound entries alike, preserves matches and indeterminate entries, and rechecks before removing unmatched entries; undo restores the original row and all fields. `blockSource.tagMatch` and `attributeMatch` default to `and`; format 3 also supports `or` independently within each group. Groups remain ANDed, and empty groups add no restriction. Each rule's optional `notifyOnSuccess` defaults to `true` (including `null`); successful changes are summarized once after the transaction commits. Disabled notifications do not suppress errors. No-op actions, explicit collection, undo, redo, and rolled-back transactions do not generate success messages. Format 4 adds optional `blockSource.tagTarget`: omitted/empty uses default selection, preferring an eligible list item over its first content block, `block` collects the tagged block itself, and `container` collects the nearest container meeting type and attribute conditions, deduplicated by block ID. Documents require an explicit `d` type. AND tags must occur in one source block; without tag conditions this option has no effect. Preview and actual collection share the same targets; changing this option preserves existing rows and fields. Format 5 adds optional `blockSource.documentDepth`: omitted or `null` means unlimited, `0` includes only each selected document itself, and `1` also includes its direct children. Other nonnegative integers set the maximum relative descendant depth. It applies uniformly to document scopes, not notebook scopes; scopes remain combined by union. Changing depth preserves existing rows and fields and does not backfill existing content. Format 6 adds each attribute condition's optional `nameOperator`: omitted/empty or `equals` retains exact full-name matching, `contains` matches a literal substring without requiring the `custom-` prefix, and `regex` uses Go regular expressions against the full name including that prefix. Only custom attributes are considered. Names and values are case-sensitive and must match on the same attribute; `exists` requires at least one name match and `notExists` requires none, ignoring the value. Name patterns are limited to 256 bytes; invalid expressions are rejected on save. Existing formats 1–5 retain their behavior; older readers reject format 6 without rewriting the database. Format 7 adds optional `blockSource.includeSelectedDocuments`: omitted, `null`, or `true` includes each selected document itself; `false` excludes it and all blocks inside it while descendants still follow `documentDepth`. This option is shared by document scopes and does not affect notebook scopes or other overlapping document scopes; scopes remain combined by union. With `false` and depth `0`, the corresponding document scope is empty. Changing it preserves existing rows and fields without automatic backfill or removal. Formats 1–6 remain readable; older readers reject format 7 without rewriting the database. Format 8 adds optional `blockSource.referenceID`: body block references must point to this block; a document target also includes its internal content blocks, excluding child documents. Embeds, ordinary links and references in database rich-text fields are excluded. Tags constrain the same reference source; sources are grouped using backlink parent rules before type and attribute filtering, and `tagTarget` is ignored. The target must be in the same encryption boundary. Automatic collection itself preserves existing rows and fields when references are removed or the target changes; older matches require explicit preview and collection. When deleting body block references in the editor, confirmation can also remove automatically collected entries that are confirmed to match no enabled collection rule. Manually added entries, entries still matching any enabled rule, and indeterminate entries are kept; undo atomically restores the deleted references, original entries, and field values. Formats 1–7 remain readable; older readers reject format 8 without rewriting the database. Format 9 adds an explicit `manual` trigger. Enabled saved rules process matching stored rows only when run interactively; their templates support `httpGet` and strict `fromJson` with existing HTTP permissions and budgets. Results are committed atomically to ordinary fields after all requests and conversions succeed, without holding the editing lock during network waits. A changed source or target database rejects the run; failures preserve old values. Every action reads the initial stored snapshot. Undo and redo reuse saved results without HTTP or automation cascades. Each execution permits at most 1,000 field writes and row additions; scheduling and persistent template-result caches are not provided. Formats 1–8 remain readable; older clients reject format 9 without rewriting the database. Format 10 adds bounded `printf`, `urlquery`, `dict`, `toString` and event-template `fromJson`/`httpGet`. Rules containing HTTP run as one separate undoable result transaction after edits commit, only for triggered entries. Failures preserve edits and previous results. A live originating main window continues the single-use tasks returned in transaction responses; background API writes do not run rules containing HTTP. Continuous edits are coalesced, stale results are discarded, and undo/redo do not fetch again. Formatting permits at most 64 arguments and 64 KiB serialized input/output; `printf` has bounded scalar-argument width/precision and excludes dynamic widths and argument indexes, and `dict` requires string keys and complete pairs. Formats 1–9, including disabled unfinished templates, remain readable; older clients reject format 10 without rewriting sources.
    * Format 11 adds the optional `primaryKeyIcon` property to `edit` and `add` actions. Omit it or pass `null` to keep the icon, pass `""` to clear it, or supply an icon code or custom emoji filename. An icon-only action uses `fields: {}`. By default, bound entries skip the icon assignment but still receive other field updates. With format 12, an `edit` action that sets `primaryKeyIcon` can also set `updateBoundIcon` to `true` to change the original document or block icon in every linked database. Omitting this option or passing `null` or `false` preserves the original icon.

      The manual interface opts into per-entry execution with rows: true. Existing calls retain atomic whole-run execution and null data. Start without runID, then continue with runID and step; status reads progress without writing and repeated steps do not replay actions. Each batch handles at most 32 matching entries, with all actions of each entry committed atomically. Code 1 returns partial progress, including succeeded, failed, pending and skipped IDs. Batches share one network and 1,000-operation budget; explicit retry starts a new round for failed and unfinished entries only. Progress is main-window-bound, valid for fifteen minutes, contains no plaintext field values, and is cleared when notebooks begin locking. The template editor can insert stable field references by name and copy field IDs.

### Get primary key values

* `/api/av/getAttributeViewPrimaryKeyValues`
* Parameters

  ```json
  {
    "id": "20240118120204-kwyzf77",
    "keyword": "",
    "page": 1,
    "pageSize": 16
  }
  ```

    * `id`: Database ID
    * `keyword`: Optional substring filter against primary-key text (case-insensitive)
    * `page`: Page number, 1-based. Defaults to `1`
    * `pageSize`: Items per page. `-1` or omitted means `16`. Values are sorted by `block.updated` descending
* Return value (real response, one value shown):

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "name": "API 测试",
      "blockIDs": ["20240118120201-kldj15t"],
      "total": 1,
      "rows": {
        "key": {
          "id": "20240118120204-w6cggab",
          "name": "主键",
          "type": "block",
          "icon": "",
          "desc": "",
          "numberFormat": "",
          "template": ""
        },
        "values": [
          {
            "id": "20240118203911-xrg9obl",
            "keyID": "20240118120204-w6cggab",
            "blockID": "20240118203831-fkfvvtx",
            "type": "block",
            "createdAt": 1706843791000,
            "updatedAt": 1706843791000,
            "block": {
              "id": "20240118203831-fkfvvtx",
              "content": "3",
              "created": 1706843791000,
              "updated": 1706843791000
            }
          }
        ]
      }
    }
  }
  ```

    * `data.rows`: A `KeyValues` object containing the primary-key (`block`) field and its paginated values
    * `data.blockIDs`: IDs of all database blocks (mirrors) that reference this database
    * `data.total`: Number of primary-key values after filtering and before pagination

### Search

* `/api/av/searchAttributeView`
* Parameters

  ```json
  {
    "keyword": "API",
    "excludes": [],
    "includeViewMatches": true
  }
  ```

    * `keyword`: Search keyword (matches database name)
    * `excludes`: Optional list of database IDs to exclude from the results
    * `excludeBoundBlockIDs`: Optional block IDs. Excludes databases bound to all listed blocks and their child views before limiting results, regardless of view filters. Omit or pass `null` or `[]` to keep the original results
    * `includeViewMatches`: Optional. When `true`, view names are also searched and matching child views contain `"matched": true`
* Return value (real response):

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "results": [
        {
          "avID": "20240118120204-kwyzf77",
          "avName": "API 测试",
          "viewName": "",
          "viewID": "",
          "viewLayout": "",
          "blockID": "20240118120201-kldj15t",
          "hPath": "正在跟进的问题/数据库/API",
          "children": [
            {
              "avID": "20240118120204-kwyzf77",
              "avName": "API 测试",
              "viewName": "表格",
              "viewID": "20240118120204-7rnmyc1",
              "viewLayout": "table",
              "matched": true,
              "blockID": "20240118120201-kldj15t",
              "hPath": "正在跟进的问题/数据库/API"
            }
          ]
        }
      ]
    }
  }
  ```

    * `data.results[]`: Each top-level result groups a database by `avID`; its `children[]` list the individual views (`viewName`/`viewID`/`viewLayout`), and `matched` identifies a view-name match when `includeViewMatches` is enabled

### Set a cell value

Updates a single cell (one field of one row). This is the primary write endpoint for cell values. The request `value` is a partial `Value` object whose shape depends on the field's `keyType`. The most common value shapes are:

| `keyType`  | `value` shape                                                                                                        |
|------------|----------------------------------------------------------------------------------------------------------------------|
| `block`    | `{"block": {"content": "First row", "id": "<boundBlockID>"}, "isDetached": false}`                                  |
| `text`     | `{"text": {"content": "Some text"}}`                                                                                 |
| `text` (rich) | `{"text": {"content": "Some text", "rich": {"spec": 1, "format": "kramdown", "content": "**Some** text"}}}` |
| `number`   | `{"number": {"content": 42, "isNotEmpty": true}}` (clear with `{"isNotEmpty": false}`)                               |
| `date`     | `{"date": {"content": 1676042451000, "isNotEmpty": true}}` (millisecond timestamp)                                  |
| `select`   | `{"mSelect": [{"content": "Done", "color": "1"}]}` (at most one option)                                             |
| `mSelect`  | `{"mSelect": [{"content": "A", "color": "1"}, {"content": "B", "color": "2"}]}`                                      |
| `url`      | `{"url": {"content": "https://siyuan.com"}}`                                                                         |
| `email`    | `{"email": {"content": "a@b.com"}}`                                                                                  |
| `phone`    | `{"phone": {"content": "1234567890"}}`                                                                               |
| `location` | `{"location":{"name":"Home","latitude":0,"longitude":0,"originalInput":"0, 0"}}` |
| `mAsset`   | `{"mAsset": [{"type": "image", "name": "", "content": "https://example.com/image"}]}`                               |
| `checkbox` | `{"checkbox": {"checked": true}}`                                                                                    |

> ⚠️ `itemID` is the **item ID**, which is the rendered item's `id` from [Render](#Render): `rows[].id` for a table or list and `cards[].id` for a gallery or kanban, inside the corresponding view instance under `groups[]` when grouping is enabled. It also equals the primary-key value's `value.blockID`. For a bound item, the bound block ID is stored in the primary-key value's `value.block.id`; these are distinct concepts and must not be assumed equal. Passing the wrong ID stores the value as an orphan that does not appear in the rendered cell.

For `mAsset`, each item uses `type: "image"` to render an image or `type: "file"` to render a file link. Updating the value replaces the entire `mAsset` array, so append operations must include the existing items.

For rich text, `text.rich.content` is the authoritative Kramdown source. The kernel validates its supported structure and derives `text.content` as the plain-text projection; a caller-provided plain-text projection is ignored. For compatibility with existing API clients, omitting `text.rich` preserves the stored rich-text payload when `text.content` is unchanged, but replaces it with plain text when `text.content` changes. Send `"rich": null` to explicitly remove rich formatting even when the plain-text projection is unchanged. Rich text fields require storage spec 9 or later. Saving an inline image such as `![Photo](assets/photo.png)` in a text field requires spec 17. Older kernels cannot open a database whose storage spec they do not support.

For `location`, `name` is optional. `latitude` and `longitude` must both be absent/null or both be finite numbers in [-90, 90] and [-180, 180], respectively; zero is valid. All coordinates implicitly use WGS84 and are stored without conversion. Explicit coordinate-system properties on location values are rejected; field-level coordinate-system settings are not provided. `originalInput` retains source text and is excluded from filtering and sorting. Omitted update members preserve existing values; to clear a location send `{"location":null}`, or explicitly clear the name and set both coordinates to null. When coordinates change, omitted `originalInput` is cleared automatically; an explicitly supplied source is retained. Text filters use `{"type":"location","text":{"content":"query"}}` and match the name and coordinates. Location fields use attribute-view storage spec 13; older kernels cannot open them. Unrelated databases retain their existing storage spec.

Primary keys (`block`) store version 1 `kramdown` sources in `block.rich`, using the text field block structure with image support. Existing version 1 `inline-ast` sources remain readable without automatic conversion. `block.richBlockDOM` is a runtime rendering; the cell update endpoint validates supported block fragments and converts edited content into the stored source. Both forms must describe the same content when supplied together. `block.content` is a derived plain-text projection. Omitting rich fields preserves the source when the projection is unchanged; replacing a rich primary key with plain text requires an explicit `block.rich: null` and omission of `richBlockDOM`. Editing a bound primary key sets its static anchor without rewriting the source document; an empty plain value restores the dynamic source. Saving a Kramdown primary key requires attribute-view spec 16; legacy inline sources require spec 15. Unedited databases retain their versions. Older clients cannot open format 16 databases; rollback requires a complete pre-upgrade snapshot.

* `/api/av/setAttributeViewBlockAttr`
* Parameters

  ```json
  {
    "avID": "20240118120204-kwyzf77",
    "keyID": "20240531232156-ahsyx8l",
    "itemID": "20240118203831-fkfvvtx",
    "value": {
      "type": "number",
      "number": {
        "content": 42,
        "isNotEmpty": true
      }
    }
  }
  ```

    * `avID`: Database ID
    * `keyID`: Field ID (the column being updated)
    * `itemID`: **Row ID** (`rows[].id` from [Render](#Render)). The legacy `rowID` parameter is deprecated and will be removed after 2026-12-01; use `itemID` instead
    * `value`: Partial `Value` object (see the table above). Unknown or unsupported keys are ignored
* Return value (real response, number value):

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "value": {
        "id": "20240531235048-4zisj1p",
        "keyID": "20240531232156-ahsyx8l",
        "blockID": "20240118203831-fkfvvtx",
        "type": "number",
        "createdAt": 1717170648596,
        "updatedAt": 1781610266432,
        "number": {
          "content": 42,
          "isNotEmpty": true,
          "format": "",
          "formattedContent": "42"
        }
      }
    }
  }
  ```

    * `data.value`: The fully-normalized value after the update (with computed fields such as `number.formattedContent`). Use this to refresh the UI rather than re-sending the request payload

### Add items

Adds one or more items (rows). Each source can either bind an existing block (`isDetached: false`) or create a detached row that exists only inside the view (`isDetached: true`).

* `/api/av/addAttributeViewBlocks`
* Parameters

  ```json
  {
    "avID": "20240118120204-kwyzf77",
    "blockID": "20240118120201-kldj15t",
    "viewID": "",
    "groupID": "",
    "previousID": "",
    "srcs": [
      {
        "id": "20240118120201-kldj15t",
        "isDetached": false,
        "content": "New row"
      }
    ],
    "ignoreDefaultFill": false
  }
  ```

    * `avID`: Database ID
    * `blockID`: The database block that owns this database (resolves target view/group)
    * `viewID`: Explicit target view. When omitted, the view selected by `blockID` is used, then the first available view
    * `groupID`: Target group ID for kanban views. Omit for table/list/gallery
    * `previousID`: Insert after this item ID. Empty means append to the end
    * `srcs[].id`: For bound blocks (`isDetached: false`), the block ID to bind. Must match the node ID pattern
    * `srcs[].isDetached`: `true` to create a detached row; `false` to bind an existing block
    * `srcs[].content`: Display text for the primary key (used when `isDetached: true`, or to override the bound block's content)
    * `srcs[].itemID`: Optional explicit item ID. Auto-generated when omitted
    * `ignoreDefaultFill`: When `true`, skip auto-filling default values into filter/group fields
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

    * The endpoint returns `null`; after it succeeds, call [Render](#Render) to fetch the updated rows (including the new row IDs needed for cell updates)

### Remove items

Removes one or more items (rows). Detached rows are deleted; bound blocks are unbound (the underlying document block is not deleted).

* `/api/av/removeAttributeViewBlocks`
* Parameters

  ```json
  {
    "avID": "20240118120204-kwyzf77",
    "srcIDs": ["20240118203831-fkfvvtx"]
  }
  ```

    * `avID`: Database ID
    * `srcIDs`: Row IDs (`rows[].id` from [Render](#Render)) to remove
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Change layout

Switches the layout type of the view selected by the database block between `table`, `list`, `gallery`, `kanban`, `calendar`, and `chart`. On success the server re-renders the view and returns it (same shape as [Render](#Render)).

The first switch to `list` initializes an independent layout with only the primary-key field visible. Subsequent switches back to this layout preserve its field visibility and ordering. Hidden fields retain their values and remain available for filtering and sorting; other layouts keep their own display settings.

* `/api/av/changeAttrViewLayout`
* Parameters

  ```json
  {
    "avID": "20240118120204-kwyzf77",
    "blockID": "20240118120201-kldj15t",
    "layoutType": "kanban"
  }
  ```

    * `avID`: Database ID
    * `blockID`: The database block that owns the view
    * `layoutType`: Target layout — one of `table`, `list`, `gallery`, `kanban`, `calendar`, `chart`
* Return value: same shape as [Render](#Render). When switching to `kanban` and a group is configured, `data.view` contains a `groups[]` array; each group is a view instance with `groupKey`, `groupValue`, plus kanban-specific fields (`coverFrom`, `cardAspectRatio`, `cardSize`, `fitImage`, `displayFieldName`, `fillColBackgroundColor`, `fields`)

### Set grouping

Sets or clears the grouping rule for a kanban view. When `group.field` is empty, grouping is removed. On success the server re-renders the view and returns it.

* `/api/av/setAttrViewGroup`
* Parameters

  ```json
  {
    "avID": "20240118120204-kwyzf77",
    "blockID": "20240118120201-kldj15t",
    "group": {
      "field": "20240118203822-io6ofxb",
      "method": 0,
      "order": 0,
      "hideEmpty": false
    }
  }
  ```

    * `avID`: Database ID
    * `blockID`: The database block that owns the view
    * `group`: Grouping rule
    * `group.field`: Field (column) ID to group by. Empty string removes grouping
    * `group.valueSource`: Optional value source — `stored` (the default when omitted) uses the stored typed value, while `rendered` uses the field's display-template result and groups it as text by value
    * `group.method`: Group method — `0` by value, `1` by number range, `2` by relative date, `3` by day, `4` by week, `5` by month, `6` by year
    * `group.range`: Optional. Required when `method` is `1` (number range): `{ "numStart": 0, "numEnd": 100, "numStep": 10 }`
    * `group.order`: Group ordering — `0` ascending, `1` descending, `2` manual, `3` follow select-option order
    * `group.hideEmpty`: Whether to hide empty groups
* Return value: same shape as [Render](#Render)

### Get filter and sort

Returns the current filter and sort rules of the view bound to a database block.

* `/api/av/getAttributeViewFilterSort`
* Parameters

  ```json
  {
    "id": "20240118120204-kwyzf77",
    "blockID": "20240118120201-kldj15t"
  }
  ```

    * `id`: Database ID
    * `blockID`: The database block that owns the view
* Return value (real response, no filters/sorts configured):

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "filters": [],
      "sorts": []
    }
  }
  ```

  When configured (real captured response), a filter and sort look like:

  ```json
  {
    "code": 0,
    "msg": "",
    "data": {
      "filters": [
        {
          "column": "20240118203822-io6ofxb",
          "operator": "=",
          "value": {
            "type": "select",
            "mSelect": [
              { "content": "Done", "color": "1" }
            ]
          }
        }
      ],
      "sorts": [
        {
          "column": "20240118120204-w6cggab",
          "order": "DESC"
        }
      ]
    }
  }
  ```

    * `data.filters`: Array of `ViewFilter`. The top level contains a single root group node `{ "combination": "and"|"or", "filters": [...] }`; the array elements are either leaf filters or nested group nodes, enabling recursive AND/OR combinations.
    * `data.filters[].column`: Field (column) ID the filter applies to (leaf node only)
    * `data.filters[].valueSource`: Optional value source for a leaf node — `stored` is the default when omitted, and `rendered` filters the field's display-template result
    * `data.filters[].operator`: Filter operator (see the operator table below; leaf node only)
    * `data.filters[].value`: Filter operand, a `Value` object (see [Set a cell value](#Set-a-cell-value) for the value shapes; leaf node only). When `valueSource` is `rendered`, use a template value in the form `{ "type": "template", "template": { "content": "..." } }`
    * `data.filters[].relativeDate`: Optional relative-date descriptor used by date filters (`{ "count": 7, "unit": 0, "direction": -1 }`; `unit`: `0` day, `1` week, `2` month, `3` year; `direction`: `-1` before, `0` this, `1` after; leaf node only)
    * `data.filters[].combination`: Group combinator, `"and"` or `"or"` (group node only)
    * `data.filters[].filters`: Child filter nodes, recursively `ViewFilter` (group node only)
    * `data.sorts`: Array of `ViewSort`
    * `data.sorts[].column`: Field (column) ID the sort applies to
    * `data.sorts[].valueSource`: Optional value source — `stored` is the default when omitted, and `rendered` sorts by the field's display-template result
    * `data.sorts[].order`: `ASC` or `DESC`

  Filter operators:

  | Value                | Description          |
  |----------------------|----------------------|
  | `=`                  | Equals               |
  | `!=`                 | Not equals           |
  | `>`                  | Greater than         |
  | `>=`                 | Greater or equal     |
  | `<`                  | Less than            |
  | `<=`                 | Less or equal        |
  | `Contains`           | Contains             |
  | `Does not contains`  | Does not contain     |
  | `Is empty`           | Is empty             |
  | `Is not empty`       | Is not empty         |
  | `Starts with`        | Starts with          |
  | `Ends with`          | Ends with            |
  | `Is between`         | Is between           |
  | `Is true`            | Is true (checkbox)   |
  | `Is false`           | Is false (checkbox)  |

### Set filter

* `/api/av/setAttrViewFilters`
* Parameters

  ```json
  {
    "avID": "20240118120204-kwyzf77",
    "blockID": "20240118120201-kldj15t",
    "data": [
      {
        "column": "20240118203822-io6ofxb",
        "operator": "=",
        "value": {
          "type": "select",
          "mSelect": [
            { "content": "Done", "color": "1" }
          ]
        }
      }
    ]
  }
  ```

    * `avID`: Database ID
    * `blockID`: The database block that owns the view
    * `data`: Full new array of `ViewFilter` objects that **replaces** the view's existing filters entirely (see [Get filter and sort](#Get-filter-and-sort)). Pass `[]` to clear all filters. The top level contains a single root group node `{ "combination": "and"|"or", "filters": [...] }`; the array elements are either leaf filters or nested group nodes, enabling recursive AND/OR combinations
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Set sort

* `/api/av/setAttrViewSorts`
* Parameters

  ```json
  {
    "avID": "20240118120204-kwyzf77",
    "blockID": "20240118120201-kldj15t",
    "data": [
      {
        "column": "20240118120204-w6cggab",
        "order": "DESC"
      }
    ]
  }
  ```

    * `avID`: Database ID
    * `blockID`: The database block that owns the view
    * `data`: Full new array of `ViewSort` objects that **replaces** the view's existing sorts entirely (see [Get filter and sort](#Get-filter-and-sort)). Pass `[]` to clear all sorts
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

    * After a successful call, verify persistence via [Get filter and sort](#Get-filter-and-sort)

### Add a field

Adds a new field (column). The field is appended to every view (table/list/gallery/kanban) at the position after `previousKeyID` (or at the default position when empty).

* `/api/av/addAttributeViewKey`
* Parameters

  ```json
  {
    "avID": "20240118120204-kwyzf77",
    "keyID": "20240118120204-7k9wzbp",
    "keyName": "状态",
    "keyType": "select",
    "keyIcon": "",
    "previousKeyID": "20240118120204-w6cggab"
  }
  ```

    * `avID`: Database ID
    * `keyID`: ID for the new field. Must be a valid node ID generated by `Lute.NewNodeID()` (14-digit timestamp + `-` + 7-char random alphanumerics, e.g. `20240118120204-abc1234`)
    * `keyName`: Field display name
    * `keyType`: Field type — one of `text`, `number`, `date`, `select`, `mSelect`, `url`, `email`, `phone`, `location`, `mAsset`, `template`, `created`, `updated`, `checkbox`, `relation`, `rollup`, `lineNumber`. `block` (primary key) cannot be added through this endpoint
    * `keyIcon`: Optional field icon (emoji or empty string)
    * `previousKeyID`: Insert the new column after this field ID. Empty string uses the layout default (first column for table, last for list/gallery/kanban)
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Remove a field

Removes a field (column) and all of its values. Returns `code: -1` with `msg: "key not found"` if `keyID` does not exist.

* `/api/av/removeAttributeViewKey`
* Parameters

  ```json
  {
    "avID": "20240118120204-kwyzf77",
    "keyID": "20240118120204-7k9wzbp",
    "removeRelationDest": false
  }
  ```

    * `avID`: Database ID
    * `keyID`: Field ID to remove
    * `removeRelationDest`: When `true` and the field is a relation, also remove the corresponding back-relation field from the destination database. Defaults to `false`
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Set global field sort

Reorders a field (column) globally — moves `keyID` to the position after `previousKeyID` in the field ordering, affecting every view.

* `/api/av/sortAttributeViewKey`
* Parameters

  ```json
  {
    "avID": "20240118120204-kwyzf77",
    "keyID": "20240118203822-io6ofxb",
    "previousKeyID": "20240118120204-w6cggab"
  }
  ```

    * `avID`: Database ID
    * `keyID`: Field ID to move
    * `previousKeyID`: Field ID after which `keyID` should be placed. Empty string moves it to the first position
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Set per-view field sort

Reorders a column within a single view's layout (e.g. a table's column order), without changing the global field ordering.

Unknown view IDs or field IDs return an error. Moving a field preserves its width and visibility, field types and stored values.

* `/api/av/sortAttributeViewViewKey`
* Parameters

  ```json
  {
    "avID": "20240118120204-kwyzf77",
    "viewID": "20240118120204-7rnmyc1",
    "keyID": "20240118203822-io6ofxb",
    "previousKeyID": "20240118120204-w6cggab"
  }
  ```

    * `avID`: Database ID
    * `viewID`: Target view. When empty, uses the first available view
    * `keyID`: Field ID to move
    * `previousKeyID`: Field ID after which `keyID` should be placed. Empty string moves it to the first position
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

## Search

Saved search criteria use the following fields:

* `name`: Criterion name, which is also its unique key
* `sort`: Result sorting method — `0` block type, `1` creation time ascending, `2` creation time descending, `3` update time ascending, `4` update time descending, `5` content order, `6` relevance ascending, `7` relevance descending
* `group`: Grouping method — `0` no grouping, `1` group by document
* `hasReplace`: Whether replacement is enabled
* `method`: Search method — `0` keyword, `1` query syntax, `2` SQL, `3` regular expression, `4` semantic search
* `hPath`: Human-readable search scope path
* `idPath`: Search scope path array
* `k`: Search keyword
* `r`: Replacement keyword
* `types`: Block type flags. Supported keys are `mathBlock`, `table`, `blockquote`, `superBlock`, `paragraph`, `document`, `heading`, `list`, `listItem`, `codeBlock`, `htmlBlock`, `embedBlock`, `databaseBlock`, `audioBlock`, `videoBlock`, `iframeBlock`, `widgetBlock`, `callout`, `tabs`, and `tabItem`
* `subTypes`: Independent subtype groups: `heading` accepts `h1` through `h6`; `list` and `listItem` each accept `o` (ordered), `u` (unordered), and `t` (task). A missing or empty group, or a group with all flags `false`, leaves that parent type unrestricted by subtype. The parent must still be enabled in `types`. Unknown top-level keys, including the former flat `h1`–`h6` and `o`/`u`/`t` flags, are ignored without error; saved subtype selections in that format must be selected and saved again
* `replaceTypes`: Replacement type flags. Supported keys are `text`, `imgText`, `imgTitle`, `imgSrc`, `aText`, `aTitle`, `aHref`, `code`, `em`, `strong`, `inlineMath`, `inlineMemo`, `blockRef`, `fileAnnotationRef`, `kbd`, `mark`, `s`, `sub`, `sup`, `tag`, `u`, `docTitle`, `codeBlock`, `mathBlock`, and `htmlBlock`

Boolean flags omitted from `types`, `subTypes`, or `replaceTypes` are treated as `false`.

### Get saved search criteria

* `/api/storage/getCriteria`
* No parameters
* Return value: `data` is an array of saved search criteria in their saved order; it is an empty array when no criteria have been saved
* For a read-only role, criteria are filtered by publish access permissions and the returned `k` and `r` values are cleared

### Save a search criterion

Creates a criterion or completely replaces the existing criterion with the same `name`. Replacing a criterion retains its current position; a new criterion is appended.

* `/api/storage/setCriterion`
* Administrator role required; unavailable in read-only mode
* Parameters

  ```json
  {
    "criterion": {
      "name": "Public notes",
      "sort": 0,
      "group": 1,
      "hasReplace": false,
      "method": 0,
      "hPath": "Public notes",
      "idPath": ["20210808180117-czj9bvb"],
      "k": "",
      "r": "",
      "types": {
        "document": true,
        "paragraph": true,
        "heading": true,
        "list": true,
        "listItem": true
      },
      "subTypes": {
        "heading": {"h1": true},
        "list": {"o": true},
        "listItem": {"t": true}
      },
      "replaceTypes": {
        "text": true
      }
    }
  }
  ```

    * `criterion`: Complete search criterion to save
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```

### Remove a search criterion

Removes the criterion with the specified name. Removing a name that does not exist is also considered successful.

* `/api/storage/removeCriterion`
* Administrator role required; unavailable in read-only mode
* Parameters

  ```json
  {
    "name": "Public notes"
  }
  ```

    * `name`: Criterion name
* Return value

  ```json
  {
    "code": 0,
    "msg": "",
    "data": null
  }
  ```
