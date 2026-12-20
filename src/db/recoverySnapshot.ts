import { LIBRARY_SNAPSHOT_LIMIT, pruneLibrarySnapshots } from "./recoveryRetention";
import type { LibraryRecords } from "./backupMerge";
import { db } from "./schema";
import type { RecoveryEntry } from "../types/recovery";
export async function captureLibrarySnapshot(label: string, applied?: LibraryRecords) {
  const [games, logs, lists, tags] = await Promise.all([
    db.games.toArray(),
    db.logs.toArray(),
    db.lists.toArray(),
    db.tags.toArray(),
  ]);
  const entry: RecoveryEntry = {
    id: crypto.randomUUID(),
    label,
    removedAt: Date.now(),
    kind: "library",
    games,
    logs,
    lists,
    tags,
    ...(applied ? { applied } : {}),
  };
  await pruneLibrarySnapshots(db.removals, LIBRARY_SNAPSHOT_LIMIT - 1);
  await db.removals.add(entry);
  return entry.id;
}
