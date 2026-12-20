import { db } from "./schema";
import type { LibraryRecords } from "./backupMerge";
import { equal } from "./backupMerge";
import { parseBackup } from "../services/backupFormat";
export const libraryTables = () => [db.games, db.logs, db.lists, db.tags];
export async function readLibrary(): Promise<LibraryRecords> {
  const [games, logs, lists, tags] = await Promise.all([
    db.games.toArray(),
    db.logs.toArray(),
    db.lists.toArray(),
    db.tags.toArray(),
  ]);
  return { games, logs, lists, tags };
}
export function validateLibrary(records: LibraryRecords) {
  parseBackup(JSON.stringify({ version: 2, ...records }));
}
export async function writeLibrary(before: LibraryRecords, after: LibraryRecords) {
  async function write<T, K>(
    table: import("dexie").Table<T, K>,
    old: T[],
    next: T[],
    key: (row: T) => K
  ) {
    const previous = new Map(old.map((row) => [key(row), row]));
    const incoming = new Map(next.map((row) => [key(row), row]));
    await table.bulkDelete([...previous.keys()].filter((id) => !incoming.has(id)));
    await table.bulkPut(next.filter((row) => !equal(previous.get(key(row)), row)));
  }
  await write(db.games, before.games, after.games, (row) => row.igdbId);
  await write(db.logs, before.logs, after.logs, (row) => row.igdbId);
  await write(db.lists, before.lists, after.lists, (row) => row.id);
  await write(db.tags, before.tags, after.tags, (row) => row.id);
}
