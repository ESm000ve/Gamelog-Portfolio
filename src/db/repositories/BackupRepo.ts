import { captureLibrarySnapshot } from "../recoverySnapshot";
import { db } from "../schema";
import { catalog } from "../../catalog";
import type { Game } from "../../types";
import { parseBackup, isFullGame } from "../../services/backupFormat";
import {
  equal,
  fillTags,
  materializeHistory,
  planBackup,
  type PreparedBackup,
  type ImportMode,
  type ConflictChoices,
  type LibraryRecords,
} from "../backupMerge";
import { readLibrary, writeLibrary, validateLibrary, libraryTables } from "../backupStorage";
export type { BackupData } from "../../services/backupFormat";
export interface BackupPreview {
  data: PreparedBackup;
  before: LibraryRecords;
}
const checkCancelled = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new Error("Import cancelled. Your library was not changed.");
};
export const BackupRepo = {
  async exportBackup(): Promise<string> {
    return db.transaction("r", libraryTables(), async () => {
      const records = await readLibrary();
      const tags = fillTags(records.tags, records.logs).tags;
      const portable = {
        ...records,
        games: records.games.map(
          ({ embedding: _embedding, embeddingModel: _model, ...game }) => game
        ),
        tags,
        logs: records.logs.map(materializeHistory),
      };
      const data = { version: 2, exported: new Date().toISOString(), ...portable };
      const json = JSON.stringify(data, null, 2);
      parseBackup(json);
      return json;
    });
  },
  async previewBackup(
    json: string,
    onProgress = (_pct: number, _message: string) => {},
    signal?: AbortSignal
  ): Promise<BackupPreview> {
    checkCancelled(signal);
    const data = parseBackup(json);
    const games: Game[] = [];
    for (const [index, game] of data.games.entries()) {
      checkCancelled(signal);
      onProgress(Math.round((index / data.games.length) * 90), "Preparing games...");
      if (isFullGame(game)) games.push(game);
      else {
        const metadata =
          (await db.games.get(game.igdbId)) ??
          (await catalog.fetch(game.igdbId).catch(() => undefined));
        if (!metadata)
          throw new Error(
            "Cannot restore game " +
              game.igdbId +
              ". Its catalog details are unavailable. Connect to the internet or use a full v2 backup."
          );
        games.push({ ...metadata, ...game });
      }
    }
    checkCancelled(signal);
    const before = await db.transaction("r", libraryTables(), readLibrary);
    return { data: { ...data, games }, before };
  },
  async applyPreview(preview: BackupPreview, mode: ImportMode, choices: ConflictChoices = {}) {
    return db.transaction("rw", [...libraryTables(), db.removals, db.playTimer], async () => {
      const current = await readLibrary();
      if (!equal(current, preview.before))
        throw new Error(
          "Your library changed after this preview. Close and reopen the backup to review the latest data."
        );
      if (await db.playTimer.get("active"))
        throw new Error("Stop or discard the active play timer before restoring a backup.");
      const plan = planBackup(preview.data, current, mode, choices);
      validateLibrary(plan.next);
      if (equal(current, plan.next)) return { recoveryId: undefined, plan };
      const recoveryId = await captureLibrarySnapshot("Library before backup import", plan.next);
      await writeLibrary(current, plan.next);
      return { recoveryId, plan };
    });
  },
  async importBackup(
    json: string,
    mode: ImportMode = "replace",
    onProgress = (_pct: number, _message: string) => {}
  ): Promise<string> {
    const preview = await this.previewBackup(json, onProgress);
    onProgress(95, "Writing to database...");
    const { recoveryId } = await this.applyPreview(preview, mode);
    onProgress(100, "Import completed");
    return recoveryId ?? "";
  },
};
