# macOS Batch 01 — data integrity, backup and recovery

**Status:** implementation candidate based on published macOS 0.0.7, not an installed or release-ready 0.0.8 build. The disconnected Mac's newer uncommitted checkout must be reconciled before release. Windows source and the user's collection were not touched.

## Scope and research

GL02-O1, GL05-R01/R02/R17/R-D05, GL05-R-D01–D06 and the Batch 04/05 same-ID merge discovery. Reviewed Research Batches 01–05 and Windows Batch 01 plus the December 17 Feedback 4 packaged renderer (0.0.6). Published macOS baseline: `88b8a28958ffe737f3a62c0547ee94325c4a16bc`.

- Reproduced overlapping log overwrite: baseline regression failed because incoming notes replaced the local notes. The former merge also replaced the entire session history. Merge now retains separate historical records, offers explicit per-field conflict choices, and defaults to keeping local values. Stable IGDB IDs identify editions; no title-based collapsing.
- Stable session/milestone IDs retain intentional same-day activity. Legacy sessions without IDs use exact-value multiset matching; differing details remain separate. A legacy finish uses the Windows-compatible legacy ID and only the recorded date/outcome. If an older Mac edited the single finish date after receiving explicit Windows milestones, preserve that distinct recorded date as an outcome-unknown legacy milestone. Lifetime hours remain independent of sessions.
- A complete shared v2 export includes collection tables: games, logs, lists, tags. Reviews, metadata, lists/ranks, notes, tags, ownership and additive history fields persist. Derived AI embeddings, preferences, credentials, timer state and recovery copies remain on the device. Missing legacy tag names are repaired using original IDs with notice. Metadata-only legacy files need cached details or internet; unavailable metadata aborts before writes.
- A review dialog shows counts, unknown durations, undated milestones, conflicts, merge/replace and cancellation. Replace requires a second confirmation. A stale review or active timer blocks commit. Import commit includes pre-change snapshot and only changed database records in one Dexie transaction; Undo checks affected records and preserves unrelated edits. Older full-library snapshots still show explicit rollback warnings.
- Native save-sheet route validates the complete data and writes a unique temporary file before same-directory atomic rename. Daily backup validates the v2 file and uses flushed temporary writes. Browser export continues to use the standard download workflow. No database version change.

## Verification

- Baseline 149 passing unit/integration tests; added baseline regression deliberately failed on old code.
- Candidate 159 passing unit/integration tests, typecheck and lint; Linux production renderer + Electron main/preload compilation and static desktop bootstrap checks passed. Tests include failed write and failed migration rollback, v1/v2, offline restore, no-op repeated import, distinct editions and histories, local conflicts, active timer, stale preview, corrupt records, scoped undo and reopening the database. Synthetic data only.
- Cross-platform parser check: extracted **only** the inspected parser and history helpers from the user's Windows 0.0.6 Feedback 4 packaged renderer. Windows parser accepted a synthetic v2 collection, Mac backup import/export, and the merged legacy/export round trip. All four tables matched exactly after the initial round trip, including milestone IDs, known/unknown/zero session durations, review, note, lifetime total, platform and ownership, ranking and favorite tag. This is parser/database verification, not native Windows runtime or actual OS transfer. Reproduce with:
  `node --import tsx scripts/verify-windows-backup-parser.mjs /path/to/Feedback4/resources/app/dist/assets`
- Linux Chromium focused backup scenario passed with isolated data (review, cancel Replace via Escape, focus return, merge local note, session history and reload). Screenshots are Linux browser renderer evidence, not macOS-native screenshots. All six focused Chromium scenarios passed (two individually retried after the cloud single-process browser terminated before creating a new page).
- Figma: [macOS UX patterns — Backup review and safe recovery](https://www.figma.com/design/TiuL5F9dS9HemUafC0ZnIM?node-id=23-2); existing SF Pro design documentation expanded, no Windows UI copied.

## Remaining gate

Reconcile with the actual local 0.0.8 and re-run tests/build. Actual macOS save sheet, packaged arm64 launch, restart and VoiceOver; native Windows-to-Mac and Mac-to-Windows transfer; interrupted real process and insufficient physical disk testing remain pending. The CI workflow is configured to exercise native Electron smoke and unsigned arm64 folder packaging where runner permissions permit. Do not start macOS Batch 02 until the gate is resolved.

The older Mac Activity/Statistics and game details still summarize one finish; the additive history stays intact in storage and backups. Full independent editing and statistics belong to Batches 05 and 09. No legacy algorithm can distinguish two identical anonymous rows from independent activity across separate exports beyond multiplicity; the merge policy is disclosed. Conflicting values require explicit user selection; local values otherwise prevail.
