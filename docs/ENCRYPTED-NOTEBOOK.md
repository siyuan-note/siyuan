# Encrypted notebooks

[中文](ENCRYPTED-NOTEBOOK.zh-CN.md)

## Feature scope

### Design goals

Encrypted notebooks store `.sy` documents, assets and their original names, attribute-view definitions, and SQLite index databases as encrypted data. Users enter a master password to unlock and access each notebook independently. Ordinary notebooks require no migration.

Encrypted notebooks are maintained as a released feature.

### Core constraints

| Aspect | Design Decision |
|---|---|
| Encryption scope | `.sy` + assets (incl. filenames) + database files + SQLite database (content + blocktree) all encrypted |
| Notebook identity | Dynamic boxID + `BoxConf.Encrypted: true` flag |
| Quantity | Multiple encrypted notebooks supported |
| Password | Shared master password (KEK envelope, per-notebook independent DEK) |
| Unlock granularity | Strictly per-notebook unlock (KEK used and discarded, ~1s Argon2id per unlock) |
| SQLite database scheme | Each encrypted notebook has its own physical SQLCipher SQLite database, isolated from the global siyuan.db |
| Isolation principle | Each encrypted notebook is an independent island — isolated from normal notebooks, and encrypted notebooks are also isolated from each other. Data, block refs, database mirroring, and moves never cross the encrypted-notebook boundary. Unlocking one encrypted notebook does not affect the locked state of other encrypted notebooks. |
| Global features | Encrypted notebooks never participate (global search / graph / block refs cannot see them) |
| Block refs | Normal refs within the notebook; cross-boundary refs forbidden (bidirectional: normal↔encrypted, encrypted A↔encrypted B) |
| AI / LLM | No functional-layer isolation — when unlocked, AI/LLM can read content directly and use in-notebook search; when locked, no usable DEK handle exists and dedicated entry points deny access. Global search, semantic search, and embedding vectorization never participate (see "AI / LLM Reachability") |
| Publish | Unsupported — publish readers and anonymous visitors cannot enumerate or read an encrypted notebook regardless of unlock state, publish password, or visibility configuration |
| Cross-boundary move | Forbidden — would break data consistency and leak |
| Database | Notebook-level storage — encrypted notebook database files follow the notebook directory, DEK-encrypted; cross-boundary mirroring forbidden |
| Flashcards / spaced repetition | Not supported (feature limitation) |
| Bookmarks | Not supported (feature limitation) |
| Tags | Not supported (feature limitation) |
| Import | Supported — imported .sy.zip and Markdown are DEK-encrypted before writing to disk, identical to manually created documents |
| Enable / Disable | Enabling requires setting a master password; disabling is limited to workspaces that have never been associated with synchronization, after all active notebook and recovery dependencies are removed or covered by verified archives that preserve the original ciphertext and key material |
| Restart behavior | All encrypted notebooks force-closed on startup (managed DEK handles exist only in process memory and must be derived again after restart); user must re-unlock |
| Existing normal notebooks | Completely untouched, zero migration |
| Existing encrypted data | Remains readable and recoverable after upgrades; format changes retain authenticated legacy reads or provide recoverable migration without requiring users to delete or recreate their data |

### Comparison with ordinary notebooks

| Aspect | Normal Notebook | Encrypted Notebook |
|---|---|---|
| Create | Anytime, no restrictions | Must first enable encryption (set master password); creating requires verifying master password |
| Open (Mount) | Direct open | Must first enter master password to unlock (~1s Argon2id each time); the application obtains a managed DEK handle |
| Close (Unmount) | Closing makes it invisible | Close = lock (stop new access + wait for or cancel in-flight work + remove DEK from the managed key cache + delete encrypted SQLite databases + best-effort cleanup of kernel-managed plaintext caches and temporary files) |
| After restart | Keeps last open state | Force-closed; must re-enter master password to unlock |
| .sy files | Plaintext JSON on disk | AES-256-GCM ciphertext on disk, transparently decrypted on read |
| assets files | Plaintext binary, original filename | AES-256-GCM ciphertext, filename desensitized, original name encrypted |
| database files | Global `storage/av/<avID>.json` (plaintext) | Notebook-level `<boxID>/storage/av/<avID>.json` (DEK-encrypted) |
| Global attribute definitions and types | `storage/global-attributes.json` | `<boxID>/storage/global-attributes.json`, authenticated with a DEK-derived `siyuan/global-attributes/v1` key and `siyuan:global-attributes:v1:<boxID>` AAD. Block values follow the document through snapshots, backup and recovery. Unknown catalog versions and failed authentication prevent replacement. |
| content SQLite database | Written to global siyuan.db (plaintext) | Written to independent siyuan-encrypted-`<boxID>`.db (SQLCipher) |
| blocktree SQLite database | Written to global blocktree.db (plaintext) | Written to independent siyuan-encrypted-`<boxID>`-blocktree.db (SQLCipher) |
| Global search | Participates (FTS hits) | Does not participate (data not in global SQLite database) |
| Graph | Participates | Does not participate |
| Block refs | Referrable by any notebook | Normal refs within notebook; cross-boundary refs forbidden (bidirectional) |
| Move doc (cross-notebook) | Supported | Forbidden across encrypted boundary |
| Doc to heading (Doc2Heading) | Supported | Forbidden across encrypted boundary |
| database mirroring (cross-notebook) | Supported | Forbidden across encrypted boundary |
| Asset file rename | Supported | Not supported (desensitized filename rename breaks the mapping) |
| Asset text recognition (OCR) | Supported | Not supported, regardless of lock state |
| Import | Supported | Supported (.sy.zip and Markdown, auto DEK-encrypted before writing to disk) |
| In-notebook search | Via global SQLite database | Via encrypted SQLite database |
| Backlinks panel | Via global SQLite database | Via encrypted SQLite database (incl. mention subquery) |
| Open doc / outline / breadcrumb / block info / float preview | Via global SQLite database | Via encrypted SQLite database |
| Database | Via global storage + global SQLite database | Via notebook-level storage (DEK-encrypted) + encrypted SQLite database |
| File history | Supported | Supported (ciphertext .sy copied verbatim to history dir; each history entry retains the boxID, object type, and stable file basename at snapshot creation, and viewing or rollback uses all three as the AAD context) |
| Deleted notebook history | Supported | Supported (entire directory backed up as ciphertext before deletion and restored verbatim; recovery also requires the matching global key backup and master password) |
| Embedding vectorization / semantic search | Participates | Does not participate (encrypted data never enters the global block_embeddings table; the embedding pipeline reads only the global SQLite database — independent of lock state) |
| Agents / AI chat / MCP | Can read content, can search | Available when unlocked (can read blocks, list docs, search within notebook); unreachable when locked (see "AI / LLM Reachability"). Global search / semantic search not included |
| Publish | Supports visibility, password, and deny configuration through `publishAccess.json` | Unsupported; publish readers and anonymous visitors can never enumerate or read it, and `publishAccess.json` cannot override this rule |
| Kernel CLI | Can operate on workspace data | Does not support encrypted notebooks or their files, whether locked or unlocked |
| Flashcards / spaced repetition | Participates | Not supported (feature limitation) |
| Bookmarks | Participates (global aggregation) | Not supported (feature limitation) |
| Tags | Participates (global aggregation) | Not supported (feature limitation) |
| List icon | User-custom emoji | Shows lock icon when closed; restores emoji when opened |
| Export (.sy.zip) | Supported | Supported (exports plaintext when unlocked; rejected when locked; see "Security Boundary" Security Premise) |
| Data sync | dejavu syncs plaintext | Unchanged (ciphertext in, ciphertext out, preserving ciphertext) |
| Delete notebook | Delete directory | Delete directory + delete encrypted SQLite database files + delete notebook-level database storage |
| Rebuild index | Full | Skipped on startup (closed); opening performs a full rebuild into the encrypted SQLite database |
| /api/file/\* | Can read, write, copy, rename, delete, or enumerate workspace files | Refuses access to any file in encrypted-notebook persistent directories (not just .sy) to prevent ciphertext disclosure or writes that bypass the encryption layer; `temp/` remains accessible to administrator file APIs and trusted plugins |

An encrypted notebook is an "island" — data is physically isolated, operations have dedicated entry points, it never participates in global features (global search/graph), it cannot be published, and documents/database files do not cross the boundary. In-notebook features (editing, block refs, backlinks, search, database, outline, history, etc.) work normally; when unlocked, AI/LLM can read content directly and use in-notebook search. Encrypted notebooks are also isolated from each other. Normal notebooks are completely unaffected.

Pasting normal-notebook content into an unlocked encrypted notebook creates independent encrypted copies of its local attachments and rewrites the pasted references. Original attachments remain unchanged, and attachments already in the target notebook are reused. Batch failures abort the paste and remove newly created copies. This does not enable cross-notebook attachment sharing or copying from another encrypted notebook, and it does not change encryption formats. Opening an encrypted attachment's file location continues to use a temporary decrypted copy.

### Feature limitations

An encrypted notebook is an island; some features are unsupported because of their cross-notebook nature or dependence on global aggregation. These are explicit feature boundaries.

- Flashcards / spaced repetition: Decks and scheduling are cross-notebook and depend on the global SQLite database; not supported

- Publish: The publish service targets read-only or anonymous visitors, so encrypted notebooks never participate whether locked or unlocked and cannot be enabled through publish passwords or visibility configuration

- Bookmarks: Global aggregation view (scans the global siyuan.db); encrypted notebooks are not supported

- Tags: Global aggregation view (scans the global spans table); encrypted notebooks are not supported

- Asset file rename: Encrypted-notebook asset filenames are already desensitized to `uuid-blockID.ext`; the disk filename participates in AAD, so renaming requires re-enveloping the whole asset

- Unused asset cleanup: Encrypted-notebook assets remain excluded from global cleanup. An unlocked notebook has its own Document panel - Notebook - More - Clean up unreferenced assets entry, with scanning and deletion restricted to that notebook

- Unused database cleanup: Encrypted-notebook database definitions are excluded from global unused-database cleanup, preventing false deletion when locked and reference relationships cannot be confirmed

## User interaction

On Windows and macOS, Settings - Authentication - Encrypted Notebook provides an optional “Follow system screen lock” switch, disabled by default. It locks all unlocked encrypted notebooks in workspaces whose kernels are owned by the desktop app, independently of the idle timeout (including when that timeout is zero). Remote connections, browser clients, Linux, and mobile clients do not emit this desktop system-lock action. However, system unlock never unlocks a notebook automatically.

The desktop main process gives responsive editor windows up to one second to submit pending input, then invokes the authenticated kernel lock operation. The kernel waits for an ongoing unlock before collecting unlocked notebooks and reuses normal unmounting to drain transactions, save history, revoke access, and clear managed keys and caches. Unresponsive windows cannot indefinitely prevent locking; input that has not reached the kernel cannot be guaranteed to persist. Failed requests are retried on system unlock or resume. This is an asynchronous lock operation, not a guarantee that the OS waits for completion before suspending.

The preference is persisted as `system.encryptedNotebookFollowSystemLock`, outside `NotebookCrypto`. Changing it does not modify key backups, authenticated payloads, ciphertext formats, or recovery material. Locking affects every client connected to the affected local kernel.

### Interaction design

| Scenario | Interaction |
|---|---|
| Enable | Settings - Authentication - Encrypted Notebook, then enable the toggle and set a master password (double input + risk confirmation) |
| Disable | Reject in workspaces currently or previously associated with synchronization, or while encrypted notebooks or related history remain in active data; local repository snapshots require verified archives before retiring their key configuration. Explicit permanent purge remains a separate operation |
| Create | File panel - "more" menu - "New encrypted notebook"; enter a name and master password to unlock and open automatically |
| Icon | Shows lock icon when closed (locked); restores user emoji when opened (unlocked) |
| Unlock | Click a closed encrypted notebook, enter the password in the master-password prompt (🔓 Unlock xxx), and wait about one second for it to open |
| Lock | Equals close: first block new operations, wait for or cancel in-flight work, then remove managed DEK handles, delete encrypted SQLite databases, and best-effort clean kernel-managed plaintext caches, temporary files, and access tokens. Unsaved edits and file history are automatically saved before locking |
| Auto-lock | Each unlocked notebook stores its own last-activity time. Real UI interaction by an authenticated user in the current workspace refreshes all currently unlocked encrypted notebooks together. A headless client can perform the same refresh through an explicit keepalive endpoint that requires authentication and the administrator role; background reads, sync, indexing, and other non-user activity do not keep notebooks alive automatically |
| Change password | Settings - Authentication - Encrypted Notebook - "Change master password" |
| Move document | A parent-only move within an encrypted notebook moves ciphertext verbatim and updates indexes; a basename change re-envelopes content. Moves between normal notebooks remain normal; cross-boundary (normal↔encrypted) moves are rejected with a prompt |
| Doc to heading | Cross-boundary rejected with a prompt |
| Block ref | Normal refs within an encrypted notebook (searching `((` only searches this notebook; backlinks panel displays normally); cross-boundary (normal↔encrypted, encrypted A↔encrypted B) blocked |
| database mirroring | Normal mirroring within an encrypted notebook; cross-boundary forbidden |
| Asset file rename | Not supported (desensitized-filename rename breaks the mapping) |
| Import | Supported: imported .sy.zip or Markdown files are auto DEK-encrypted before writing to disk |
| File history | Supported (must unlock the corresponding encrypted notebook before viewing; the history index stores no plaintext content) |
| Deleted notebook | Supported (ciphertext backup; recovery requires the matching global key backup and master password; retaining this history prevents direct deletion of its key backup) |
| Publish | Unsupported; publish-access editing offers no configuration entry for an encrypted notebook or any of its documents, and the publish service never exposes them regardless of authentication state |
| Export | Supported (identical to normal notebooks; must unlock first, exports plaintext. Rejected when locked) |
| Sync | Unchanged (ciphertext in, ciphertext out, preserving ciphertext) |

### Usage guide

#### First-time enablement

1. Go to Settings - Authentication - Encrypted Notebook and toggle it on

2. Set a master password (double input + risk confirmation). The master password is the unified key for all encrypted notebooks — you must remember it; there is no recovery backdoor

3. Once enabled, you can create a new encrypted notebook from the file-panel "more" menu; enter a name and master password to unlock and open it automatically

> Strength recommendation: 12+ characters, mixed case + digits + symbols. The stronger the master password, the higher the brute-force resistance (there is no password-recovery backdoor).

#### Daily use: unlock and lock

- Unlock: Click a closed encrypted notebook, enter the master password, and wait about one second for Argon2id derivation before it opens. Unlocking only affects that notebook; other encrypted notebooks stay locked
- Unlock location: Locked notebooks appear under Closed notebooks by default. Enable Show locked notebooks in the document tree under Settings - Authentication - Encrypted Notebook to keep the notebook name and lock icon visible in the tree. The notebook's position can change when it locks. The kernel closes the notebook's index database and revokes access to its encryption key while it is locked

- Lock: Closing the notebook equals locking. The kernel stops new access, waits for or cancels in-flight work, revokes managed DEK handles and database connections, and best-effort cleans kernel-managed plaintext caches, temporary files, and tokens. Locking after use is the most important security habit because it minimizes key and plaintext exposure

- After restart: All encrypted notebooks are force-closed; you must re-enter the master password to unlock (managed DEK handles exist only in process memory and must be derived again after restart)

> Important: An encrypted notebook provides its strongest application-level protection while locked, but locking only best-effort cleans application-controlled memory and temporary data; it does not promise erasure of every transient copy in the operating system or storage media. While unlocked, callers authorized by the main application (APIs, plugins, AI/LLM including MCP) can read plaintext just like a normal notebook; publish readers, anonymous visitors, and the kernel CLI are always denied (see "Security Boundary" Security premise).

#### Changing the master password
Go to Settings - Authentication - Encrypted Notebook - Change master password. The operation rewraps each notebook's WrappedDEK and protects historical recovery keys with the new password without re-encrypting document data. Key backups are refreshed and synchronized. The current backup and password can still recover deleted-notebook history created before the password change.

> Important semantics: password change uses the KEK envelope model — the DEK itself does not change; only a new KEK (derived from the new password) re-wraps the WrappedDEK. This means changing the password does not revoke the old password's decryption ability: if the old password and an old WrappedDEK (retained in sync endpoints, backups, or historical snapshots) leak together, the same DEK can still be unwrapped, decrypting current data. If you suspect the old password has leaked, export the content as plaintext, import it into a freshly created encrypted notebook (new DEK), and securely delete the plaintext files after confirming the migration rather than only changing the password.

#### Multi-device sync
Encrypted-notebook ciphertext `.sy`/assets/database files sync along with the data (ciphertext in, ciphertext out, preserving ciphertext); the global key material (MasterSalt etc.) is also automatically backed up to the sync directory. No manual "enable" is needed on a new device after sync:

An encrypted notebook's open state is never inherited across devices. Even if the synchronized `conf.json` records that another device had the notebook open, the UI and kernel must treat it as closed and skip indexing whenever the local process has no DEK for that notebook; entering the master password unlocks and mounts it locally.

When sync removes an encrypted notebook currently mounted on this device, the kernel completes the local deletion transition before any full-reindex branch, exit early-return, or UI reload: it closes admission, drains active leases, clears the DEK and mount state, deletes dedicated index databases, and completes global-index cleanup. The now-missing disk configuration is never used to decide whether cleanup is required.

1. Configure the same sync account on the new device and complete a sync

2. Sync pulls the key backup to the local machine; the kernel auto-restores the "enabled" state

3. Just click the encrypted notebook and enter the master password to unlock and use it

If the notebook still shows as locked on the new device after sync, that is normal — click it and enter the master password.

Sync recovery can validate backup integrity but cannot prove that a backup is the newest version. Therefore, keep an independently versioned key backup. When historical copies conflict, the system cannot determine freshness automatically; before recovery, the user confirms a version from trusted source and time information.

#### Import and export

- Import: Supports importing `.sy.zip` and Markdown; content is automatically DEK-encrypted before writing to disk, identical to manually created documents

- Export: Identical to normal notebooks (must unlock first; exports plaintext). `.sy.zip`, HTML, Word, PDF, Markdown, etc. are all supported; export is rejected while locked

- Publish: Unsupported. Encrypted notebooks and their documents never appear through the publish service, and unlocking or setting a publish password cannot enable them

Data.zip imports can update the current workspace on desktop and mobile. The import is analyzed before any active data is written. When an encrypted notebook conflicts with an existing notebook, the dialog defaults to skipping conflicts and also offers overwrite and cancel. Skipping preserves the notebook directory and its key material; the result lists skipped notebook IDs before the interface reloads. Overwrite retains the existing path-based semantics: matching paths are replaced and destination-only files are preserved. It is not a mirror restore and does not propagate deletions.

Noncanonical notebook path aliases are rejected before import. Cancel is available before submission; while committing, the dialog cannot be canceled or closed, including with Esc or the mobile back action. Unsubmitted preparations expire after 30 minutes and are reclaimed on startup or the next import; expired preparations can still be canceled. Committed recovery files remain available.

Importing encrypted content requires a master password that authenticates a compatible key configuration, notebook envelopes, metadata, documents, assets and database definitions. Backups from before a password change can use authenticated historical keys without reverting the current password or discarding recovery keys. The same notebook ID or password string alone does not establish compatibility. Different encryption states or different data keys cannot be merged directly. An incomplete local key configuration must be recovered before importing encrypted content. The source archive's password-migration journal is never installed as an active operation. Existing ciphertext formats, AAD and key derivation remain unchanged.

Affected notebooks stop accepting new operations and wait for existing operations before replacement; they remain locked after import. All selected content is staged and verified before commit. Replaced files and key material are retained with the uploaded archive under `<workspace>/conf/data-imports/<operation ID>/`; a persistent journal restores unfinished batches before notebook mounting or sync. Retain these recovery files until the imported data and required history have been verified. Legacy `/api/import/importData`, CLI and MCP callers do not silently overwrite encrypted conflicts; the interactive workflow uses the typed prepare, commit and cancel endpoints.

If rollback itself fails, writes, new notebook operations, key adoption and sync remain blocked. Starting another import retries recovery under exclusive access before preparing the archive; admission resumes only after recovery succeeds. Recovery also runs before notebook mounting and sync at startup.

#### What if I forget the password
It cannot be recovered — by design (no backdoor). Even if the ciphertext has been synced to the cloud, it cannot be decrypted without the master password. You must remember the master password; using a password manager is recommended.

#### Recovering from a lost key backup
If both `conf/conf.json` and the key backup in the sync directory are lost (an extreme case), re-enabling the encrypted-notebook feature will be rejected with a prompt to restore the backup file. As long as you can recover `data-crypto-backup.json` from another synced device or a previously exported key file, you can import it via the "Import key" button shown in `Disabled` or `RecoveryRequired`, or manually restore it to `<workspace>/data/.siyuan/` and re-enable, then unlock with the master password matching that key.

Restoring deleted encrypted-notebook history also requires the global key backup matching its WrappedDEK and the master password. While you still need that local recovery path, do not permanently purge either the history or its matching key backup; disabling must refuse to proceed when it discovers such a dependency.

#### Suitable scenarios for encrypted notebooks

- Private diary, financial records, medical information

- Work secrets, business plans, contracts

- Concern about device loss or theft — once encrypted, even if the disk data is recovered, it remains ciphertext without the master password

#### Unsuitable scenarios for encrypted notebooks

- Daily notes, study notes (the extra encryption overhead is not worth it)

- Content that needs global search (encrypted notebooks do not participate)

- Content that must be made available through the publish service (encrypted notebooks cannot be published)

- Knowledge networks needing cross-notebook block refs (cross-boundary forbidden)

- Documents needing cross-notebook move/reorganize (cross-boundary forbidden)

- Scenarios needing cross-notebook database mirroring (cross-boundary forbidden)

- Content needing flashcard review (not supported)

- Content needing bookmark/tag management (not supported)

- Content you do not want AI/LLM to touch (AI can read it when unlocked; keep it locked if that matters)

- Large numbers of large files (assets fully decrypt on every browse)

#### Daily usage habits

1. You must remember the master password: Forgetting it = data permanently unrecoverable (no backdoor)

2. Lock after use: Reduce the DEK's exposure time in memory

3. Don't store all your notes in encrypted notebooks: Store only what is truly sensitive

4. Master password strength: Recommend 12+ characters, mixed case + digits + symbols

5. Backup: Keep versioned ciphertext backups and their matching key backups separately; losing the master password or every matching key backup makes the ciphertext unrecoverable

## Data and storage

### Key architecture

```
User master password
    │ Argon2id(global MasterSalt, 64MB/3 passes/4 threads)
    ▼
   KEK (key-encryption key, memory-only, used and discarded)
    │ AES-256-GCM envelope
    ├─→ unwrap BoxConf.WrappedDEK → DEK₁ → encrypts notebook 1's .sy/assets/database file/SQLite database
    ├─→ unwrap BoxConf.WrappedDEK → DEK₂ → encrypts notebook 2
    └─→ unwrap BoxConf.WrappedDEK → DEK₃ → encrypts notebook 3
```

- Argon2id: Memory-hard key derivation configured with 64 MB, 3 passes, and 4 threads

- DEK: Per-notebook independent 32-byte random key; the key that actually encrypts data

- KEK envelope: Changing the password only re-wraps the DEK; data is not re-encrypted

- KEK not cached: Derived on every unlock; strict per-notebook isolation

#### MasterSalt Backup and Cross-Device Recovery

MasterSalt is the global root of KEK derivation — the master password + MasterSalt derive the KEK via Argon2id, and the KEK then unwraps each notebook's WrappedDEK. Losing MasterSalt permanently locks the data: even with the same master password, a changed salt derives a different KEK, so old WrappedDEKs cannot be unwrapped. A backup-and-recovery mechanism is therefore introduced.

Backup: `<DataDir>/.siyuan/data-crypto-backup.json`, storing the full NotebookCrypto (MasterSalt/KEKVerifier/KDFParams/HistoryKEKs). Located inside DataDir, it therefore enters the dejavu sync scope. It is refreshed when enabling encrypted notebooks and when changing the master password. Only a workspace that has never been associated with synchronization can disable encryption and remove the active backup. Disabling checks active notebook and history dependencies and verified archive coverage for local recovery snapshots, then preserves versioned key material before removing the active backup. The file uses plaintext JSON, with the verifier and historical KEKs stored as ciphertext, matching their representation in `conf/conf.json`.

Each encrypted notebook separately stores `<DataDir>/<boxID>/.siyuan/notebook-crypto-backup.json`, containing that notebook's BoxEncryption key envelope (WrappedDEK/WrapNonce and authenticated metadata). The global `data-crypto-backup.json` supplies the KEK derivation identity, while the per-notebook `notebook-crypto-backup.json` supplies the wrapped DEK; therefore, neither file can replace the other.

Recovery triggers (covering scenarios such as conf.json loss, sync to a new device, importing Data.zip):

| Trigger scenario | Function | Password required? | Notes |
|---|---|---|---|
| After sync completes | `restoreNotebookCryptoConfigFromBackup` | No | When encryption is disabled locally, load the synchronized configuration and keep all notebooks locked |
| After a legacy Data.zip import | `restoreNotebookCryptoConfigFromBackup` | No | Same; covers "backup arrived with Data.zip but the local machine is not enabled" |
| Interactive Data.zip import | `CommitDataImport` | Yes, when encrypted content is selected | Authenticate compatible keys and the selected ciphertext before commit; preserve current password and history recovery keys |
| Unlock on a device with encryption disabled | `resolveNotebookKEK` | Yes | Authenticate the backup and recover the configuration |
| Unlock after enabling encryption independently | `resolveNotebookKEK` | Yes | Prefer the authenticated local configuration if it can unwrap all live notebook keys. Otherwise check the synchronized backup |
| Enable encryption with existing notebooks, history or a backup | `deriveNotebookCryptoBackupCandidate` | Yes | Authenticate the existing backup and reuse its salt |

Devices that enable encryption independently generate different salts even with the same master password. Before switching keys, the kernel authenticates the synchronized backup and checks every live encrypted notebook and all discoverable deleted-notebook history. When a notebook has different key envelopes, the data keys recovered with the local and synchronized keys must agree and the notebook metadata must authenticate. A pending or unreadable password migration or unverifiable history blocks the switch. When only the authentication fields of the same master key need repair and all historical keys are identical, damage to unrelated history files does not block the repair. If the keys conflict, keep each device's workspace and key backups. The kernel does not merge independent keys.

During unlock, the kernel commits recovery only after authenticating the target notebook metadata and opening its indexes. It first saves the previous global configuration, key backup and each live encrypted notebook's configuration and key backup under `conf/notebook-archives/<ID>/keys/`. If the configuration cannot be saved, the original configuration remains in place and the notebook stays locked. Recovery keeps the local auto-lock interval and leaves the synchronized backup unchanged. Read-only unlock uses the verified keys temporarily without persisting the configuration, creating a key archive or repairing notebook key backups.

If the local configuration is already in use and the notebook configuration and its backup have different wrapped keys, the kernel checks whether the same data key authenticates both sets of metadata. If that check fails, it authenticates the notebook's documents, assets and database definitions with the selected key before repairing either record.

Config recovery vs key recovery, separated: Config recovery only needs to read the backup file and load back the salt/verifier (no password required, since salt is not secret and data remains undecryptable without the password); key recovery requires the password to derive the KEK and verify against the verifier. This allows the "enabled" state to be reached automatically after sync/import, so the user can unlock by entering the master password.

Manual key export/import: Beyond auto-sync, users can manually export/import the key backup under Settings - Authentication - Encrypted Notebook, as an independent recovery channel outside sync (e.g. when sync is unavailable, for cross-account migration, or offline physical transfer).

| Operation | Entry | Notes |
|---|---|---|
| Export key | Shown when enabled | Copies `data-crypto-backup.json` to the export directory for download; the user keeps it (API: `/api/notebook/exportNotebookCryptoBackup`) |
| Import key | Shown in `Disabled` or `RecoveryRequired` | Uploads a local backup file; after validation it is written back to `<DataDir>/.siyuan/` and the local config is restored (`Enabled=true`). Use the master password matching that key to unlock afterwards (API: `/api/notebook/importNotebookCryptoBackup`) |

Import guard: a complete `Enabled` configuration rejects import to avoid overwriting the existing salt and orphaning WrappedDEKs. `RecoveryRequired` permits import only when the authenticated candidate key can unwrap every live encrypted notebook and every kernel-enumerable deleted-notebook history dependency. The backup file itself does not contain the master password (salt is not secret, verifier is ciphertext), so export/import does not leak plaintext data; unlocking still requires the master password.

Recovery guard: When encrypted notebooks or encrypted history remain in active data, `EnableEncryptedNotebook` recovers existing key material instead of regenerating MasterSalt, which would orphan old WrappedDEKs. Missing or unauthenticated material requires recovery. `DisableEncryptedNotebook` refuses workspaces currently or previously associated with synchronization, even after pausing sync, clearing provider settings, archiving notebooks, or exporting the key. In a workspace that has never been associated with synchronization, it checks live notebooks, related history, and local recovery snapshots; active directories must be explicitly archived and removed or purged, and remaining encrypted snapshots must have verified archive coverage. Original ciphertext and keys remain in the archives, and current key variants are preserved separately before reset. Offline media and external snapshots cannot be enumerated reliably; keep an independently exported matching key backup for any such copies you may need to restore.

Prerequisite: `restoreNotebookCryptoConfigFromBackup` only takes effect when the local `Enabled=false`; it never overwrites an in-use local config.

### Encrypted file layout

```
<workspace>/
├── conf/conf.json                          ← global encryption config (MasterSalt/KEKVerifier)
├── storage/av/                             ← normal-notebook database files (plaintext)
├── data/
│   ├── .siyuan/
│   │   └── data-crypto-backup.json         ← NotebookCrypto backup (MasterSalt/KEKVerifier, synced; see MasterSalt backup and cross-device recovery)
│   ├── <boxID>/                            ← encrypted notebook directory
│   │   ├── .siyuan/
│   │   │   ├── conf.json                   ← BoxConf (Encrypted=true + WrappedDEK)
│   │   │   └── notebook-crypto-backup.json ← per-notebook BoxEncryption backup
│   │   ├── *.sy                            ← AES-256-GCM ciphertext
│   │   ├── assets/
│   │   │   └── <uuid>-<blockID>.ext        ← single-file encrypted container, filename desensitized
│   │   └── storage/av/
│   │       └── <avID>.json                 ← database file (DEK-encrypted)
│   └── <normal-notebookID>/                     ← normal notebook (plaintext, untouched)
├── history/                                ← history directory (ciphertext stored verbatim)
│   └── <timestamp>-update/
│       └── <boxID>/                        ← encrypted-notebook history (ciphertext .sy + ciphertext database files)
└── temp/
    ├── siyuan.db                           ← global SQLite (plaintext, no encrypted-notebook data)
    ├── blocktree.db                        ← global blocktree (plaintext, no encrypted-notebook data)
    ├── siyuan-encrypted-<boxID>.db         ← encrypted-notebook content SQLite database (SQLCipher)
    └── siyuan-encrypted-<boxID>-blocktree.db ← encrypted-notebook blocktree SQLite database (SQLCipher)
```

### .sy / assets / database file encryption

`.sy` transparent encryption (filesys layer):

- `DEKProvider` callback injected (avoids circular dependency)

- Decrypts after read, encrypts before write; cache stores plaintext

- Reading an encrypted notebook's title requires a full read + decrypt before parsing

- `.sy` AAD binds the boxID, object type, and stable file basename `<rootID>.sy`, excluding every parent-directory component. The basename matches the decrypted root-block ID and is globally unique within the notebook

- Parent directories are outside AAD, and the application continues to build document topology from the existing directory structure. Loading verifies that the basename matches the decrypted root-block ID and rejects duplicate object IDs within one notebook, invalid paths, and hierarchy cycles, but does not provide cryptographic integrity for parent-directory relations

assets encryption:

- On upload, fully read into memory + encrypt + write (cannot stream-encrypt)

- Filename desensitization: encrypted-notebook asset filenames are `<uuid>-<blockID>.<ext>`; the original name, plaintext size, and chunk count are authenticated encrypted metadata in the same asset container

- New containers start with `SYAE`; authenticated encrypted metadata contains `spec=2`, a 32-byte `containerID` generated by the operating system CSPRNG for each write, the original name, plaintext size, and chunk count. Content-chunk AAD is `siyuan:asset:<boxID>:assets/<diskName>:content:v2:<lowercase hexadecimal containerID>:<zero-based chunk index>`; name metadata uses the same asset prefix followed by `:metadata`. Chunks or metadata from different writes cannot be interchanged; rollback of an entire old container remains outside the protection boundary

- On read, authenticate and decrypt the name metadata first, then authenticate and decrypt each content chunk; downloads use the original name stored in the container

- Legacy `SYAE` assets whose metadata omits both `spec` and `containerID` remain readable, using `siyuan:asset:<boxID>:assets/<diskName>:content:<chunk index>` for chunk authentication. Name reads, content reads, export, and historical snapshots support this format. Explicit null versions, missing required new-format fields, unknown versions, and authentication failures are rejected without trying another version's AAD

- New or re-saved assets use version 2. Opening, previewing, downloading, or exporting does not rewrite the original file or require users to recreate assets. The legacy format retains its original per-chunk authentication and cannot retrospectively detect whether chunks from different writes were spliced. Re-saving creates a version 2 container with chunk binding but does not prove that the old content was never spliced. Compatible reads provide no downgrade or rollback protection; a replacement in the legacy format is checked under that format's rules

- Encrypted notebooks disable the global assets fallback; notebook-level is mandatory

- Asset file rename is forbidden because the desensitized disk filename participates in AAD and renaming requires re-enveloping the whole asset

- The original name and content reside in one encrypted container, so there is no cross-file name-mapping transaction; write failures are returned to the caller

database file encryption:

- Path fallback: encrypted-notebook database files are stored at `<boxID>/storage/av/<avID>.json`; normal notebooks still use global `storage/av/`

- Read: first check the global path; on miss, iterate opened encrypted notebooks; after finding, DEK-decrypt then JSON-parse

- Save: after JSON serialization, route by path (global plaintext / encrypted-notebook DEK-encrypted)

- First creation: `RenderAttributeView` looks up the boxID from the blockID and presets ownership

- Mirroring: encrypted notebooks are forbidden from cross-boundary mirroring; within-notebook mirroring stores notebook-level `blocks.msgpack`

## Implementation and interfaces

### SQLite database isolation

```
Normal-notebook operations:
  frontend → API → original function → global blocktree.db → global siyuan.db

Encrypted-notebook operations (dedicated read path, with boxID):
  frontend(with notebook) → API handler dispatch → InBox function
    → encrypted blocktree SQLite database → encrypted content SQLite database
```

Write path: Converges on a single entry point; selects db by notebook. Index queue, blocktree writers, index corrections are all routed by notebook.

Read path: Three-layer fall-through — the handler layer dispatches by the `notebook` parameter; original functions forward to the InBox variant (normal path passes empty boxID); the low-level wrapper decides routing by whether the encrypted SQLite database is open, whereas an empty boxID always goes to the global SQLite database.

Deep full-routing principle: Every SQL call on the read path of an encrypted notebook (including deep helpers: ref counts, block name/alias, child-block recursion, FTS counts, highlighting, mention search, refs definition queries, etc.) is routed to the encrypted SQLite database and never leaks to the global SQLite database.

Generic-entry fallback: Core functions like `GetBlockTree` / `ExistBlockTree` / `GetBlockTrees` / `LoadTreeByBlockID` automatically iterate opened encrypted notebooks when a global lookup misses.

### Block-reference boundary checks

Block refs of an encrypted notebook: normal within the notebook, forbidden across the encrypted boundary. Three layers of defense:

1. Frontend search dispatch: When typing `((` or `{{` in an encrypted notebook triggers a search, the request includes a `notebook` parameter; the kernel only searches that notebook's own encrypted SQLite database, so results exclude other notebooks' blocks

2. Handler dispatch: Encrypted notebooks call a dedicated search variant

3. Write-time fallback check: Before a transaction commits, the tree is traversed and each block-ref node is checked for crossing the boundary; if so, it is downgraded to plain text (ref attributes cleared, anchor text kept). Defends against hand-entered block IDs, drag-and-drop, paste, direct API calls

### Cross-boundary move rules

Encrypted notebooks forbid moving documents across the encrypted boundary (normal ↔ encrypted, bidirectional).

Data-corruption risk: Cross-notebook moves use a filesystem Rename to directly move `.sy` bytes, with no encrypt/decrypt conversion. Therefore, ciphertext moved to a normal directory is unreadable; plaintext moved to an encrypted directory is unreadable. Indexes also cannot be migrated across dbs.

Move within the same encrypted notebook: A `.sy` ciphertext object's AAD binds only its stable basename, not its parent directory. A move that preserves the basename follows normal within-notebook move semantics and may Rename ciphertext verbatim without re-enveloping the root or descendants. Only a basename change verifies and decrypts with the old basename and re-envelopes with the new one. Indexes are updated after the move, and failure handling remains the same as for a normal notebook; no additional encrypted hierarchy metadata is introduced.

Security-leak risk: When moving from an encrypted notebook to a normal notebook — the document body escapes encryption protection; associated resources must be moved out and decrypted together; the reference network binding blocks to subdocuments is split or leaked along with it; index-metadata cross-db migration breaks isolation.

Design stance: An encrypted notebook is an island; content does not enter or leave (moving out of an encrypted notebook to a normal one would leak plaintext; the reverse would corrupt the ciphertext).

### AI / LLM reachability

The visibility of encrypted notebooks to AI/LLM through supported notebook-specific entry points is determined by the lock state; there is no separate functional-layer switch to hide content from AI. Global search, semantic search, and embedding vectorization never include encrypted content.

When locked: AI/LLM (including MCP and agents) cannot obtain a usable DEK handle, and every encrypted-notebook entry point denies access. Dedicated databases are closed and disk content is ciphertext, so these callers cannot read encrypted content.

When unlocked: the DEK is in memory, so AI/LLM can read encrypted-notebook content and search within a notebook — MCP tools can list encrypted notebooks and their documents, read block content, run in-notebook FTS search, etc. However, global search, semantic search, and embedding vectorization still do not include encrypted content (encrypted data never enters the global `block_embeddings`/`blocks` tables; physically unreachable), see "Encrypted Notebook vs Normal Notebook" comparison table.

Design stance: there is no "hide from AI" isolation at the functional layer, because such isolation is neither thorough nor easy to reason about. Supported entry points cannot access content after locking, but locking does not replace process- and OS-level protection. Users only need to understand one rule: lock sensitive content after use.

### Performance differences

| Operation | Normal Notebook | Encrypted Notebook | Reason |
|---|---|---|---|
| Unlock (Mount) | Instant | ~1 second delay | Argon2id key derivation (intentionally slow for brute-force resistance) |
| Open document | Read disk + parse JSON | Read disk + AES-GCM decrypt + parse + encrypted-db query | Extra decrypt + encrypted-db query |
| Save document | Render JSON + write disk | Render JSON + AES-GCM encrypt + write disk | Extra encrypt |
| Upload assets | Stream to disk | Fully read into memory + encrypt + write | Cannot stream-encrypt; large files cause memory pressure |
| Browse assets | Direct ServeFile | Read disk + decrypt + output | Decrypts on every request, no browser cache |
| database render | Global blocktree + plaintext JSON | Encrypted blocktree + DEK-decrypt JSON | Extra JSON decrypt; batch IAL load routed by notebook |
| database save | Plaintext JSON to disk | DEK-encrypt + write | Extra encrypt |
| In-notebook search | FTS query on global SQLite database | FTS query on independent encrypted SQLite database | SQLCipher page-level decrypt ~5-10% overhead |
| DB connections | 1 global | 1 global + 2 per unlocked encrypted notebook | Each encrypted-db connection pool ~20 connections |
| When locked | No extra overhead | Managed key handles revoked; caches and temporary files cleaned on a best-effort basis | Cold-start latency on next operation |

Performance summary:

- Daily editing experience: Nearly imperceptible. AES-GCM encryption/decryption is microsecond-level; document read/write is bottlenecked by disk IO

- Noticeable latency: Unlock ~1s, large-asset browsing (full decrypt per request with no cache), first access after lock (cold start)

- Zero impact on normal notebooks: Encryption and routing logic short-circuits for non-encrypted notebooks

### State machine and concurrency rules

The global state is `Disabled`, `Enabled`, or `RecoveryRequired`. In normal steady state, `Disabled` has no live encrypted notebook or kernel-enumerable key dependency. If startup discovers encrypted notebooks or recovery artifacts while global configuration is missing or disabled, it enters `RecoveryRequired`, never treats them as normal notebooks, and waits for a matching key backup to be restored. Under `Enabled`, each encrypted notebook independently has one of these states: `Locked`, `Unlocking`, `Unlocked`, `Locking`, or `Error`, and starts as `Locked` after application startup.

Encrypted identity detection is fail-closed. If a valid boxID has a missing or damaged `conf.json` or notebook key backup, the presence of a current ciphertext marker or an encryption identity already confirmed by the current process sets the notebook to `Error` and denies normal-notebook reads and writes; the kernel never auto-creates an `Encrypted=false` configuration. Only the notebook-deletion flow may remove the runtime identity, after draining lifecycle leases and clearing the local DEK, mount marker, dedicated databases, and caches.

| Transition | Preconditions | Invariants after success | Failure handling |
|---|---|---|---|
| `Locked → Unlocking → Unlocked` | Master-password verification succeeds and ciphertext configuration matches | A usable DEK handle exists only in managed memory; dedicated databases are open; notebook-specific entry points are allowed | Revoke derived KEK/DEK handles, close opened resources, and return to `Locked` |
| `Unlocked → Locking → Locked` | Atomically close admission to new operations and wait for or cancel in-flight operations | No usable managed DEK handle or database connection remains; kernel-managed plaintext caches, temporary files, and tokens have undergone best-effort cleanup | Enter `Locked` after key and database cleanup; a temporary-file cleanup failure only records diagnostics without plaintext and is retried on exit or next startup |
| `Unlocked → Error` | Ciphertext authentication fails, database opening fails, or an invariant is violated | Immediately deny reads and writes; never fall back to a normal-notebook path | Close resources and retain diagnostics without plaintext; the user can only lock or unlock again |
| Change master password | All encrypted notebooks are `Locked` | All WrappedDEKs, global configuration, and backup update as one recoverable transaction | Keep old configuration and backup usable; no subset of notebooks becomes unlockable only with the new password |

One lifecycle controller per notebook manages state, operation admission, and the active-operation count. Reads, edits, exports, previews, sync, indexing, history view or restore, and AI/MCP access obtain a shared lifecycle lease only while `Unlocked`, and hold it through parsing, cache publication, HTTP response or download completion, and asynchronous-result registration. Unlock-and-open completes under one per-notebook transition lock; a mount failure rolls back only an unlock created by that operation and never locks a DEK or mount already used by a concurrent request. Lock and delete atomically change the state to `Locking` and close admission, acquire the exclusive lifecycle lease after cancelling or draining active work, then close databases, revoke managed DEK handles, and best-effort clean caches and temporary artifacts while exclusive. They publish `Locked` after key handles and database connections are removed; a temporary-file deletion failure does not block locking, but it is logged and retried on exit or next startup. No new plaintext response, cache refill, or database reconnection may occur after locking completes, but a temporary plaintext copy whose deletion failed may remain on disk.

The global configuration lock is acquired before any notebook lifecycle lock. An operation involving multiple notebooks acquires lifecycle locks in lexicographic boxID order. DEK-cache, database, file, and other subsystem locks are acquired only after lifecycle locks and released before them. Reverse acquisition, reacquiring the global configuration lock while holding a subsystem lock, and acquiring a lower-level lock while holding a higher-level one are forbidden. Auto-lock stores activity time per notebook, but one authenticated user interaction in the current workspace or an explicit keepalive refreshes every unlocked notebook together. A periodic job checks elapsed time using the system clock, so a system-clock adjustment can advance or delay the trigger accordingly; auto-lock is a convenience protection, not a precise security timing boundary.

### Feature boundaries, plaintext temporaries, and interface rules

Text recognition (OCR) is not supported for assets in encrypted notebooks, regardless of lock state. Manual recognition returns a localized "unsupported" message, and automatic recognition skips encrypted-notebook assets. No OCR text may be generated for these assets or written to the global OCR store or search index.

Unsupported publishing, flashcards, bookmarks, tags, asset rename, global unused-asset cleanup, and unused-database cleanup must be handled uniformly by the frontend, HTTP API, plugin API, MCP, and import paths: return an explicit "unsupported" error for encrypted-notebook targets and create no global index, global attribute, or deferred task. Existing legacy data must not be loaded, aggregated, or written back. Publish authorization is independent of lock state and takes precedence over `publishAccess.json`; existing publish configuration cannot make an encrypted notebook visible again. Error codes and localized messages remain stable for callers.

The dedicated `/api/asset/getUnusedEncryptedBoxAssets` and `/api/asset/removeUnusedEncryptedBoxAssets` endpoints require an explicit unlocked encrypted notebook. The scan authenticates all notebook documents and database definitions, includes static agent-session and tool-attachment references, and protects a referenced PDF's `.sya` companion. Any read, authentication, parsing, or traversal failure aborts the scan. Deletion revalidates only the confirmed candidates while coordinating notebook admission, editing transactions, and synchronization; active competing requests require a retry. Ciphertext is authenticated and completely backed up before removal. Failure restores source files; uncommitted cleanup journals under the workspace's `.siyuan/asset-cleanup/` are recovered before startup synchronization. Historical ciphertext keeps its original format and basename. The existing global history index may store desensitized filenames, paths, and timestamps, including after locking, but never original filenames or plaintext contents. No global asset-content index, OCR data, or plaintext cache is populated.

A rejection must state the concrete reason and the available remedy, and one generic message must not cover unrelated reasons: importing a `.sy.zip` that contains flashcards must name the affected documents or deck and point to removing the flashcards in the source notebook or importing into a regular notebook; a locked notebook must ask for unlocking; a cross-boundary move or reference must explain that an encrypted notebook is an isolated space instead of returning "operation not supported".

Every raw entry point that might bypass dedicated read/write paths is registered, including file APIs, kernel CLI, MCP file tools, WebDAV, plugin file interfaces, export download URLs, preview URLs, and background tasks. Encrypted-notebook persistent directories always reject direct access through raw entry points to avoid ciphertext disclosure or writes that bypass the encryption layer. Workspace `temp/` is general temporary storage accessible to administrator file APIs, archive APIs, and trusted plugins, so it is not part of the encrypted access-control boundary. WebDAV continues to deny the entire `temp/` directory unconditionally to avoid exposing temporary data through a remote file service. Adding an entry point requires separate review of whether it touches encrypted-notebook persistent directories or temporary plaintext.

#### Temporary Plaintext Lifecycle

Exports have two classes: a user-selected external destination may contain plaintext after a risk prompt; kernel-managed previews, conversions, downloads, and intermediates use `temp/export/<boxID>/<kind>/<exportID>/`. The first-level boxID identifies cleanup ownership, not access permission. Normal exports and plugin temporary files must not use a valid boxID as their first-level name under `temp/export/`.

The in-memory `managedEncryptedExports` tokens manage download-link expiry and lifecycle; they are not a security boundary against local files, administrator APIs, or trusted plugins. Lock, delete, cancellation, failure, and normal exit revoke related tokens and best-effort remove `temp/export/<boxID>`. At application startup, entries whose first-level name is a valid boxID are at least scanned and removed; generic desktop temporary-directory initialization also clears the entire `temp/export` directory. No caller may rely on files under `temp/` surviving across processes. Deletion failure only records diagnostics without plaintext and does not prevent the notebook from entering `Locked`; exit or the next startup retries cleanup. Logs, error reports, thumbnails, OCR/conversion output, and clipboard handling contain no plaintext by default unless the user explicitly sends content to an external program.

When the desktop opens an unlocked encrypted asset externally or reveals its file location, `/api/asset/resolveAssetPath` authenticates the asset and returns a plaintext copy under `temp/export/<boxID>/external/<exportID>/<original filename>`, preserving its extension for system file associations. Revealing the location selects this copy; external edits are not written back to the encrypted attachment. The request holds a notebook lifecycle lease through response completion. Locking and startup perform best-effort cleanup under the managed temporary-directory rules. Locked notebooks and authentication failures still reject access and preserve source ciphertext.

Native mobile save flows must call `AcquireExportFile` to obtain a lease containing the path, name, size, and lease ID, then call `ReleaseExportFile` from a `finally` path after copying and verification finish. Encrypted exports must not use legacy path-only or name-only interfaces because those calls cannot cover the native copy phase with a lifecycle lease.

## Compatibility and recovery

### Archiving notebooks that cannot be unlocked

`keys/persisted-conf.json` contains the process's most recently generated persistence form of the notebook encryption configuration, captured before the synchronous configuration write. Archive creation reads this in-memory snapshot instead of reopening `conf/conf.json`; if no persistence form has been generated, it uses the current encryption configuration. The key name and recovery readers remain compatible with existing version 1 archives. Existing backup and password-migration candidates are retained and authenticated during recovery.

Encrypted notebook archives use the separate `siyuan-encrypted-notebooks` container, version 1. Existing document, asset, attribute-view, AAD, and key-envelope formats remain unchanged. Archives include the selected notebook directories, related local history, their files from local repository snapshots, and available global encryption configuration, key backups, and password-migration records. Deferred assets and missing local snapshot chunks must be completed before removal can be committed. File lists, sizes, and SHA-256 digests verify copying completeness, not ciphertext authentication or guaranteed recoverability.

Archive preparation and removal confirmation are separate operations. Before confirmation is committed, source directories, history, key material, and remaining relevant snapshots are checked again; changes require a new archive. Starting a download in a browser or older mobile client does not establish that saving completed, so the user must explicitly confirm an independently saved copy. A persistent operation record moves selected source directories to `<workspace>/conf/notebook-archives/<operation ID>/removed/`, preserving the archive and original recovery material. Uncommitted moves are rolled back at startup without generating new deletion history. Partial removal preserves global keys, and removal propagates through normal data synchronization. Repository snapshots are not automatically deleted. In a workspace associated with sync, confirming removal does not permit retiring the shared key configuration. Pausing sync or clearing its provider settings does not remove the association. In a workspace that has never been associated with sync, before retiring the old key configuration, encrypted recovery dependencies must be covered by complete archives, and versioned key material is preserved before clearing old key fields, including `HistoryKEKs`.

The first recovery version accepts only a separate workspace without encryption keys or encrypted data and with synchronization disabled. Users supply the original master password and may provide a matching key backup recovered later. Recovery first validates the archive version, paths, file inventory, key-backup HMAC, historical keys, notebook envelopes, metadata, and document, asset, and attribute-view ciphertext in an isolated staging directory. Only successful authentication permits installation; notebooks remain locked. Existing global encryption configuration and backup variants are retained as recovery candidates; enabled configurations are never overwritten, and invalid or missing authenticated material is never replaced with fabricated keys. Archived repository snapshots become notebook deletion history, while the original archive preserves snapshot IDs and paths. Failures and interruptions retain the uploaded original and roll back uncommitted destination directories. Recovery never discards old ciphertext, bypasses authentication, or promises to recover data after losing the master password or all matching key material.

Recovery verifies the master password against a matching key configuration before extracting the payload. The expanded data must fit within half the free space remaining after reserving up to 1 GiB on the workspace drive. The other half accommodates the authenticated installation copy. Failed recovery discards temporary extracted data and retains the uploaded archive.

### Existing-data compatibility policy

Existing encrypted data is the compatibility baseline. Format and key-management changes must preserve access to existing data and its recovery paths; development status must never justify requiring users to delete or recreate their data. This covers documents, assets and their original names, attribute-view definitions, key envelopes, backups, history, and sync snapshots.

S3 sync snapshot indexes can include an optional 32-byte `legacyObjectsMAC` when the ciphertext checksums of all legacy file records have been verified. It binds their stored sizes and checksums to the snapshot ID and `fileVersionsMAC`. Clients can verify the records in a batch when both the file versions and current S3 metadata match. Otherwise they check individual records. Chunk verification remains independent. Older clients ignore the field, and existing snapshots require no migration.

Clients can recheck previously verified records from the same source using their stored sizes and opaque strong ETags only when both the saved and current responses distinguish the objects. Opaque tags are case-sensitive and never supply checksums for `legacyObjectsMAC`. Hexadecimal checksums verified against the ciphertext can differ in letter case. Conflicting sizes or strong ETags observed across pages, downloads, and upload checks stop publication. When repairing a legacy snapshot without a file version digest, the client rechecks a missing record before attempting conditional creation.

When two records with the same legacy ID differ only in milliseconds, the client verifies the original cloud timestamp against any snapshot digest. A new snapshot can use a content ID to preserve the exact timestamp. A restored backup keeps the existing local record and binds its local digest to that record. Neither device needs to overwrite historical records or change the cloud snapshot.

Document-source transaction conflicts retain the current files, including later moves or deletions. The original version 1 recovery record is archived under `conf/document-source-recovery/<transaction ID>/record.json` before its active record is completed through index recovery. Ciphertext snapshots remain ciphertext; available global key configuration, key backups, password-migration records, and notebook key envelopes are retained alongside them. Archiving verifies copying and does not authenticate ciphertext. Recovery indexing uses authenticated source snapshots without rewriting document sources; closed or locked notebooks defer indexing until they are mounted. Corrupt or unsupported recovery records and source authentication failures remain errors and preserve their originals. No document format, AAD, key derivation, or existing authenticated reader changes.

Database bindings follow the same isolation boundary. When importing a `.sy.zip` into an encrypted notebook, bindings to blocks included in that import are remapped to the imported blocks; bindings to blocks outside the import become detached rows, preserving row IDs, stored text, and other field values. Imported document backlinks retain only databases included in the archive. Import must not write database backlinks into documents outside the target boundary. Ordinary imports retain bindings to existing ordinary documents. Adding or replacing bound rows and editing a bound primary key must validate the boundary before changing either the row or the document.

Existing invalid database backlinks are not silently deleted or resolved across encryption boundaries during export. Export reports the affected database ID and preserves the source data. To diagnose an affected document, compare its `custom-avs` entries with the databases in its permitted storage scope, retain a backup, and explicitly remove only confirmed invalid bindings. Missing files, corrupt data, and authentication failures remain errors; merely unlocking another encrypted notebook does not make its databases part of the document's export scope. This binding correction does not change ciphertext formats, AAD, keys, or legacy authenticated readers.

Table-cell rich text uses document `Spec: "4"` and an optional `TableCellRich` source envelope inside the authenticated plaintext AST. Existing document versions remain readable without converting their cells. Document encryption envelopes, AAD, subkey derivation, and recovery keys are unchanged. Reads, exports, history, snapshots, and recovery authenticate ciphertext first, then validate the document and rich text versions; unknown or damaged source is rejected while preserving the original data. Inline projections may be rebuilt only after authentication and source validation succeed.

Legacy database primary-key rich text uses attribute-view spec 15 and the same version 1 `inline-ast` source as document titles. Existing attribute-view versions, including spec 14 plain primary keys, remain readable without interpreting Markdown-looking text. Ciphertext envelopes, AAD, keys and recovery material are unchanged. Reopening, exporting, history, snapshots and recovery authenticate the database source before validating the inline source and rebuilding projections. Unknown or corrupt versions preserve their original files and fail. Bound rows, inline block references and assets retain the database notebook boundary; editing a bound primary key changes its static anchor rather than the source document or block. Newly edited primary-key rich text uses the text field Kramdown source structure and requires attribute-view spec 16. Existing spec 15 inline-ast sources remain readable and are not converted on read or unchanged submission. Only databases saving the new source upgrade. Older clients cannot open an upgraded database; rollback requires restoring a complete pre-upgrade snapshot. The previous authenticated ciphertext remains recoverable through the existing atomic write and snapshot paths; no envelope, AAD or key changes are introduced.

Saving a chart view raises that database to format 18. Its authenticated definition stores the chart settings and field IDs. Readers calculate the points after applying access restrictions and filters. Older clients require a complete snapshot from before the upgrade to reopen that database. This version uses the existing ciphertext envelope, keys, history and backup readers.

Saving an inline image in a database text field requires database format 17. The image uses the existing Kramdown source and notebook asset storage. Format 16 and earlier databases retain their version when saving ordinary text fields. Restoring a pre-upgrade snapshot recovers the previous authenticated version.

### Security boundary

Security premise: An encrypted notebook provides its strongest application-level protection while closed (locked). After locking completes, new operations are denied, managed DEK handles and database connections are removed, and kernel-managed plaintext caches, temporary files, and tokens are cleaned on a best-effort basis; this does not promise erasure of every transient copy in the Go runtime, OS swap, crash dumps, or storage media. When open (unlocked), the application holds a usable DEK handle, and callers authorized by the main application — APIs, third-party plugins, AI/LLM (including MCP and agents) — can read plaintext content and use in-notebook search through supported notebook-specific entry points; global search, semantic search, and embedding vectorization do not participate. The publish service is an explicit exception: publish readers and anonymous visitors cannot enumerate or read encrypted notebooks regardless of unlock state, and publish passwords, visibility configuration, and `publishAccess.json` cannot override this rule. The kernel CLI likewise rejects encrypted notebooks and their raw files regardless of lock state. Encryption protects data at rest and unreachability through supported entry points after locking; it does not protect visibility to callers authorized by the main application while unlocked. Therefore, treat an unlocked encrypted notebook as a normal notebook in active use within the main application and lock it immediately afterwards.

Protected (ciphertext on disk):

- `.sy` document body (encrypted)

- assets binary files (encrypted)

- assets filenames (desensitized, original name encrypted)

- notebook icon, list sort weight, and sort mode (authenticated ciphertext in `BoxCrypt.Metadata`)

- database files (columns/rows/cell values/view config/content snapshots, encrypted)

- content SQLite database (blocks/FTS/attributes/refs, SQLCipher-encrypted)

- blocktree SQLite database (block-tree metadata: ID/path/title, SQLCipher-encrypted)

- .sy and database files in the history directory (ciphertext stored verbatim)

Not protected:

- MasterSalt/KEKVerifier in `conf.json` (designed to be plaintext: salt is not secret, verifier is ciphertext)

- BoxConf.WrappedDEK (ciphertext, requires KEK to unwrap)

- DEK-derived values and transient plaintext copies that may be created by the process or operating system, including swap, hibernation images, and crash dumps; locking revokes managed key handles and best-effort clears application-controlled caches only

- Plaintext exports under `temp/` that have not yet been cleaned up; administrator file APIs, archive APIs, trusted plugins, and local processes can access them

- The content field of history indexes (left empty; neither plaintext nor ciphertext)

- Metadata leakage (encryption does not conceal): file count, directory structure, file sizes, modification times (mtime), asset file extensions, blockID timestamps. Encrypted-notebook asset filenames are desensitized to `uuid-blockID.ext` but the extension is visible; old ciphertext retained in sync endpoints or historical snapshots is held by those storage providers, so the encrypted notebook cannot revoke their copies

API protection:

- `/api/file/*`: refuses access to any file in encrypted-notebook persistent directories (not just .sy), preventing ciphertext disclosure or writes that bypass the encryption layer; workspace `temp/` remains accessible

- Publish service: `RoleReader` and `RoleVisitor` can never access an encrypted notebook or its documents, blocks, attribute views, and resources; unlock state and publish-access configuration do not change the result

- Kernel CLI: rejects encrypted notebook/block targets and direct paths below `<workspace>/data/<encrypted-notebookID>/`; it cannot be used to unlock, read, write, export, or manipulate encrypted notebook data

### Threat model and security scope

This feature protects data-at-rest confidentiality and inaccessibility through supported entry points after a notebook is locked. The design assumes an attacker may obtain current or historical ciphertext from the workspace, sync service, or backup media, but does not know the master password and cannot control the running application or operating system while the user has unlocked a notebook. AES-GCM provides confidentiality, integrity, and origin-context authentication for an individual encrypted object; it does not provide availability, version freshness, rollback protection, or deletion of retained ciphertext copies.

The following are outside this feature's security boundary and must be stated in product UI and user documentation:

- While a notebook is unlocked, APIs, plugins, MCP, and AI/LLM authorized by the main application, as well as a local attacker able to read the application process memory, may obtain plaintext; publish readers and anonymous visitors are outside this scope and are always denied

- Local processes that can read workspace files, administrator file APIs, and trusted plugins can read temporary plaintext exports that have not yet been cleaned up; the temporary directory is not an access-control boundary

- Files intentionally exported by the user, clipboard contents, screenshots, printouts, content shared with third parties, and plaintext files saved outside the workspace are protected by the user

- OS swap, hibernation images, crash dumps, filesystem snapshots, and malware are not absolutely protected by clearing application memory; locking performs best-effort cleanup only within the application's control

- A sync service or backup holder may retain, delete, replace, or roll back ciphertext. Replacement and rollback can cause denial of service or data rollback; they cannot decrypt valid ciphertext without the master password

- Parent directories are excluded from AAD, so an attacker who can write workspace ciphertext may move valid ciphertext with an unchanged basename within the same notebook, and the application treats the new parent as the current document topology. Content, notebook, object type, and stable object ID remain authenticated, but parent-directory topology has no cryptographic integrity guarantee

"Only ciphertext remains after locking" means that encrypted-notebook persistent data remains encrypted and that managed temporary files, caches, and key handles have undergone best-effort cleanup. It does not guarantee that workspace `temp/` contains no plaintext left by a crash, file lock, or permission error. It also excludes files deliberately exported to an external location and does not promise erasure of transient or historical copies retained by the process, operating system, or underlying storage medium.

### Ciphertext, key, and database format

Persistent formats are layered; global KDF configuration, key envelopes, and per-object data envelopes are not conflated:

1. Data-object envelope: Every `.sy`, asset, and database-definition object contains at least a format marker or version, an algorithm identifier, a 96-bit nonce generated by the operating system CSPRNG, ciphertext, and an authentication tag. The current format constructs AAD deterministically as `format domain + boxID + object type + stable object ID`, excluding parent directories and absolute paths. A `.sy` stable object ID is its canonical basename `<rootID>.sy`; an asset uses its desensitized disk basename, a database definition uses its avID, and a fixed singleton file uses a versioned constant ID. An asset's original name is authenticated encrypted metadata in the same asset container. After decryption, the internal object ID matches the AAD object ID, and duplicate object IDs within one notebook are rejected. Randomness failure aborts the write. Nonce uniqueness is probabilistic: the current implementation has no persistent per-purpose-key invocation counter shared across restarts, devices, and restored backups, and therefore does not enforce a lifetime invocation bound. This is a limitation, not a guarantee of unlimited safe use. Adding such enforcement requires a versioned multi-device key-lifecycle and recovery design that preserves access to existing data. An authentication tag cannot retrospectively identify nonce reuse, so the design never claims such reuse will automatically cause authentication failure

2. Global key and envelope metadata: `NotebookCrypto` stores the KDF algorithm and parameters, MasterSalt, verifier format, KEK-envelope version, and backup-HMAC version; `BoxConf.WrappedDEK` stores each notebook's DEK envelope. They are not duplicated in every data object

3. Purpose separation: Each notebook's DEK derives subkeys with fixed domain separators for file content, assets, database definitions, content SQLCipher, and blocktree SQLCipher. Asset-name metadata and content chunks share the asset subkey and are separated by distinct AAD suffixes; a separate subkey for every object type is not required. The KEK may be used directly for the verifier, DEK wrapping, and backup HMAC, with those uses separated by different algorithms, versioned AAD, or authenticated data formats. WrappedDEK authentication is not incorrectly placed in a DEK domain

4. Database compatibility metadata: SQLCipher version, cipher parameters, index kind, and schema version are stored in the SQLCipher-authenticated encrypted_index_meta table and checked before the index is reused. Content and blocktree indexes are rebuildable; an index without compatibility metadata, with incompatible settings, or that fails to open is closed; after the notebook key and metadata and all source documents authenticate, both indexes may be recreated and populated by mounting. Failure to authenticate a source document preserves the source and residual indexes and returns an error. Rebuilding never weakens cipher parameters or falls back to plaintext SQLite

5. Rename and format stability: The current document format constructs AAD from the stable object ID and is already frozen as a compatibility baseline. Existing unversioned `SYAE` assets remain readable without requiring users to delete or recreate attachments when upgrading to version 2. Writes use version 2; reads do not force migration of files or historical snapshots. A parent-only move does not re-envelope content. A stable-basename change authenticates and decrypts with the old basename and creates a new envelope with the new basename. Future changes to envelopes, AAD semantics, or key derivation require an explicit format version and authenticated legacy reads, or a recoverable migration before the legacy reader is removed. Migration authenticates source data first and preserves the original data and matching recovery material so failure or interruption remains recoverable; resetting MasterSalt, discarding keys, or deleting data must never resolve format incompatibility. Unknown formats, corruption, and authentication failures preserve the original files and return an error without falling back to plaintext or bypassing authentication. Every format change requires fixtures from the supported previous format to verify affected read, export, history, backup, and recovery paths

Document Spec `8` stores [pre-references](PRE-BLOCK-REF.md) in the authenticated document using the existing envelope, keys, and recovery material. Only documents that use this feature need the new version. Upgrade all clients before using it. Older readers that support only Spec `7` or earlier must preserve unsupported documents without overwriting them. Rebuild `pre_refs` only in the notebook's encrypted database. After unlocking, wait for the index to be ready before resolving targets within that notebook. Locked notebooks and failed authentication never fall back to a plaintext index.

Document Spec `7` adds the complete `DocumentTitle` inline source inside authenticated `.sy` plaintext; it does not change the ciphertext envelope, AAD, key derivation, MasterSalt, or key backups. Readers authenticate the existing envelope before validating the source version and nodes. Older documents without this field retain their literal plain titles and remain readable without rewriting current files or historical snapshots. Unknown or malformed title sources are errors, with the original ciphertext preserved; a summary must never substitute for an unreadable source. Title assets, outgoing references, backlinks, and derived anchor caches remain within the notebook's existing access and index boundary, including when other encrypted notebooks are unlocked. History, backup, sync, and recovery preserve the complete source and matching recovery material. Viewing old history does not force migration; rollback authenticates the historical source before serializing the restored tree under the existing target-envelope rules. See [the `.sy` format](SY-FORMAT.md#11-complete-document-title-source-spec-7).

The SQLCipher main database, WAL, SHM, rollback journal, temporary files, and backup copies are protected objects. They remain in controlled directories and use their corresponding purpose key. Locking, crash recovery, and history snapshots enumerate these companion files; unencrypted SQLite pages, query results, or diagnostics must never be written to a global temporary directory.

### Backup, recovery, and metadata policy

`data-crypto-backup.json` is recovery material, not a secret. It contains a format version, backup ID, creation time, content digest, and KEK-based HMAC. After the master password derives the KEK, a missing or mismatched HMAC rejects recovery rather than acting as a compatibility fallback. Recovery must not silently overwrite enabled configuration. A malformed backup or a backup incompatible with existing encrypted notebooks enters an error state instead of generating a new MasterSalt.

On a password change, live notebooks' WrappedDEKs are rewrapped under the new KEK. Previous KEKs and the outgoing KEK are deduplicated, individually authenticated and encrypted under the new KEK with the versioned AAD `siyuan:history-kek:v1`, and stored in `HistoryKEKs`. The global backup digest and HMAC protect this field, and the password-change migration manifest retains it for recovery. Removing the last notebook involved in migration must not discard historical keys before the backup transition completes. Recovery and unlock try the current KEK, then historical KEKs unwrapped from authenticated configuration; plaintext KEKs are cleared after use and not cached. Historical ciphertext directories need no rewriting. The current backup and password can recover envelopes retained through earlier password changes, including directories later restored from another device or an offline snapshot.

The complete password change is serialized with synchronization and repository snapshot readers. An outstanding migration blocks manual snapshot creation and upload-capable synchronization. Download-only recovery retains its existing local safety checkpoint, excludes the local migration manifest from its comparison index, and cannot replace or delete that manifest. Downloaded notebooks receive the retained envelopes before the user authenticates the new password to finish the global backup transition. These guards preserve existing ciphertext and recovery formats.

Backup persistence follows the project's existing file-write semantics. The global `data-crypto-backup.json` is written to a random temporary file in the same directory and then atomically replaced; each notebook's `notebook-crypto-backup.json` uses the ordinary file-lock-protected configuration write. Neither path makes an additional power-loss durability guarantee through file or directory `fsync`. Startup validates the structure and digest that can be checked without a key; recovery validates the HMAC and key-envelope compatibility after the master password is entered. Corruption or mismatch is safely rejected instead of generating replacement key material.

An HMAC proves only that a party without the KEK did not alter the backup; it does not prove that the backup is the latest version. The current scope introduces no trusted external monotonic counter, so an authenticated historical backup or ciphertext may pass validation. `BackupID` and `CreatedAt` are information for diagnostics and manual comparison, not rollback anchors. Sync, history, and recovery flows must not describe successful authentication as proof of freshness or source trust. Strong rollback prevention requires independent trusted state and is outside this design's scope.

Sync endpoints and offline backups are storage that may be lost, copied, or rolled back but cannot read plaintext. Trustworthy KEK-based authentication cannot be established before the master password is entered. Therefore, users keep at least one independent, versioned key backup and understand that losing the master password or every matching MasterSalt backup is unrecoverable. Disabling must reject current or prior sync associations and unresolved active notebook, history, or local snapshot dependencies. Explicit verified archiving preserves ciphertext and key material outside active data before retiring the key configuration; permanent purging is a separate user action. External and remote copies cannot be enumerated reliably, so retaining their matching key backup is the user's responsibility.

| Category | May be exposed |
|---|---|
| Document body, attribute values, original asset names, database cells, index text | No |
| boxID, directory structure, file count, ciphertext size, modification time, asset extension, block-ID time information | Yes |
| Notebook name | Yes. The notebook list and encrypted-notebook status API retain the name while locked so users can identify the notebook they intend to unlock; the name is therefore outside the confidentiality boundary |
| Icon, sorting, document title/count, relation count, tags, bookmarks, history and snapshot names | Must not be exposed while locked by default; if compatibility requires exposure, list each field here and explain it in the UI |

### Security design of history features

```
File history:
  edit triggers history generation → ciphertext .sy copied verbatim to history dir
  auto-generated before close/exit → ensures history is captured even after locking
  history index → content left empty (ciphertext not indexed for search)
  view history → read the snapshot boxID, object type, and stable file basename, then reconstruct the original AAD for decryption (notebook must be unlocked)
  roll back → decrypt with the snapshot AAD → verify that the root-block ID matches the basename → load tree → let WriteTree serialize the restored content and re-envelope it with the target basename

Deleted-notebook history:
  before deletion → entire directory backed up as ciphertext to history dir
  restore → copy the ciphertext directory back verbatim without opening it; authenticate WrappedDEK with the matching global key backup and master password when unlocking
  key retention: active history prevents key removal; verified archiving preserves history and matching keys outside active data before removing the dependency

database history:
  generate → encrypted-notebook database files copied from notebook-level dir to history dir
  view → decrypt with the boxID and object purpose/identifier recorded by the snapshot, never with the absolute history-directory path as AAD
  roll back → encrypted-notebook database file/resources rolled back to notebook-level dir
```

Parent directories below the history root are not part of AAD. Every history entry retains, in an unambiguous canonical form, the `boxID`, object type, and stable file basename or object identifier at snapshot creation; these values may be encoded by a fixed history layout or stored as metadata committed with the snapshot. Changing only a live document's parent directory leaves its AAD context unchanged; if its basename changes, existing history continues to authenticate with the old basename. Rollback first verifies the ciphertext and that the basename matches the decrypted object ID, then restores under the target parent directory. Document rollback also normalizes the tree and resolves duplicate block IDs, so WriteTree serializes the restored content and creates a fresh envelope even when the basename is unchanged. The historical ciphertext remains intact. Copying a deleted notebook back is a closed-state restoration, not proof that the current key backup matches; authentication happens on unlock, and a missing matching backup may be supplied later. Missing, malformed, or mismatched snapshot context rejects viewing and rollback; the implementation must not parse ciphertext as plaintext or replace the snapshot basename with the current basename.

Manual database automation uses automation format 9 without changing the encryption envelope, AAD or key derivation. Formats 1–8 remain authenticated and readable through the existing export, history, backup and recovery paths; older clients reject format 9 without rewriting its source. Manual execution holds notebook lifecycle leases while reading snapshots, confirming HTTP access and committing ordinary field values. Network waits do not hold the editing transaction lock. Failed, canceled, stale or unauthenticated executions preserve existing values and ciphertext; undo and redo reuse stored results without HTTP. No plaintext HTTP-response cache is persisted.

Automation format 10 retains the same authenticated storage envelope and readers for formats 1–9. Event-triggered HTTP tasks persist no plaintext snapshots: pending tasks contain only identifiers and digests, expire within five minutes, and require the originating live main window. They acquire notebook leases before reading or fetching; locked, corrupt or unauthenticated sources cannot continue. Edits commit before network waits, and results commit atomically as a separate undoable transaction only while snapshots remain current. Failure or cancellation preserves the saved edits and previous results; replay performs no HTTP.

Manual per-entry automation commits each source record and all of its cross-database actions through the existing authenticated transaction and undo paths. A failed record preserves its old values while earlier successes remain saved. Pending progress keeps only IDs, rule digests, counters and permission-scope identifiers; it holds no decrypted snapshots, response bodies or notebook leases. Every continuation authenticates current sources and checks the exact originating main session, and notebook locking clears progress and cancels active requests. Retrying never removes supported readers, changes key material or falls back to plaintext; no document, database or encryption-envelope format changes are introduced.

## Verification

### Security acceptance matrix

| Scenario | Expected result |
|---|---|
| Access to encrypted-notebook persistent directories while locked through UI, HTTP, file APIs, CLI, MCP, WebDAV, plugins, and background tasks | Other than the explicitly exposed notebook name, cannot decrypt, write, copy, delete, or enumerate encrypted content; administrator file APIs and trusted plugins may still access an export copy in `temp/` that has not yet been cleaned up |
| Access a locked or unlocked encrypted notebook through the publish service using anonymous access, a publish-reader account, and public/protected/private/forbidden configuration | Cannot enumerate notebooks, documents, blocks, attribute views, or resources and cannot obtain plaintext; lock state, publish authentication, and `publishAccess.json` do not change the result |
| Unlock, lock, application restart, and authentication failure | Only `Unlocked` permits a managed DEK handle and database connections; after failure or restart, entry points deny access and application-controlled plaintext caches, temporary files, and handles undergo best-effort cleanup |
| Lock concurrent with response generation, cache publication, export, preview, sync, indexing, or history restore | Lock succeeds only after all in-flight lifecycle leases end; no late plaintext response, cache refill, newly created temporary file, usable token, or database reconnection follows success, except for an existing temporary file whose deletion failed |
| Move a document within one encrypted notebook, then clear caches and restart | When the basename is unchanged, ciphertext remains unchanged and authenticates with the stable object ID; the new parent takes effect under normal-notebook semantics, the old directory location is absent, and failure handling matches a normal notebook |
| Refs, moves, mirrors, assets, and database operations between an encrypted notebook and a normal notebook or another encrypted notebook | Island boundaries hold; rejection creates no partial files, global indexes, or relation data |
| Encrypted asset-container write fails | The caller receives an error, no separate name mapping or plaintext temporary file is created, and an incomplete target file cannot be read as a valid asset |
| Open an unversioned legacy asset after upgrading, or read a historical snapshot containing it | Original names and content remain readable; preview, download, and export work without rewriting source ciphertext; re-saving writes version 2 |
| Swap chunks or name metadata between different writes of a same-named version 2 asset, or mix metadata and chunks from old and new formats | Content authentication fails without falling back to another version; unknown versions, explicit null versions, and incomplete new metadata are rejected by both name and content reads |
| An archive source parent, archive entry path, or symbolic link points into an encrypted notebook | Check every source entry before packing and every target entry before extraction; an invalid archive must not write other entries first; ordinary archives remain usable |
| A block read omits the notebook parameter, or a batch spans encrypted notebooks | Acquire response leases for every notebook based on actual block ownership and hold them until the response is written; reject unknown ownership rather than returning content without a lease after a later unlock |
| Delete an encrypted notebook while retaining history, then disable or restore | Active history prevents key removal; the matching backup and master password restore it. Verified archiving preserves ciphertext and keys outside active data before removing the dependency; permanent purging is a separate action |
| Move a document's parent directory or change its basename after creating history, then view or restore the old entry | Authenticate and decrypt with the snapshot boxID, object type, and stable basename recorded by the history entry; rollback serializes the restored tree and re-envelopes it with the target basename while preserving the historical ciphertext, while missing snapshot context rejects the operation |
| Disk inspection of files, assets, databases, WAL/SHM, history, snapshots, and logs | No readable body, asset contents, original asset names, or plaintext SQLite pages exist in encrypted-notebook persistent locations; `temp/` may contain plaintext during export or after cleanup failure |
| Restart after an abnormal exit | Startup removes at least entries under `temp/export/` whose first-level name is a valid boxID; generic temporary-directory initialization may also remove other exports and plugin temporary files |
| Ciphertext tampering, path substitution, and backup corruption | Authentication or format validation fails safely; never fall back to a normal path, generate replacement key material, or silently overwrite configuration |
| Both an encrypted notebook's `conf.json` and notebook key backup are missing, or sync removes an encrypted notebook that is currently open locally | Ciphertext or runtime identity sets the former to `Error` without creating a normal configuration; the latter drains in-flight leases and clears the DEK, mount, dedicated databases, caches, and indexes even though `Conf.GetBox` is empty after deletion |
| Nonce randomness failure or discovering nonce reuse afterwards | Reject before encryption on randomness failure; no persistent lifetime invocation bound is currently enforced. AES-GCM authentication cannot detect nonce reuse that already occurred; discovery requires migration to a new DEK, not merely changing the master password |
| Replay an authenticated historical ciphertext object or key backup | It may validate as an authentic old version but is never claimed to be freshest or from a trusted source; rollback risk is explicit, and the current design does not claim rollback prevention |
| Master-password change and KEK rewrapping | WrappedDEKs, historical KEKs, and backups update through a recoverable transaction; the current password can recover old envelopes after repeated password changes, notebook deletion, backup import, and interrupted migration; old-password exposure warnings remain accurate |
| Concurrent multi-notebook operations and auto-lock | Lock order has no deadlock; authenticated UI activity or an explicit keepalive refreshes all currently unlocked notebooks, while background work does not refresh them automatically; a locking notebook admits no new lease |
