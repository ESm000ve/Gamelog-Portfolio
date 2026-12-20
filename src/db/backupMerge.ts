import type { Game, Log, UserList, Tag } from "../types";
import type { BackupData } from "../services/backupFormat";

export interface LibraryRecords {
  games: Game[];
  logs: Log[];
  lists: UserList[];
  tags: Tag[];
}
export type PreparedBackup = Omit<BackupData, "games"> & { games: Game[] };
export type ImportMode = "merge" | "replace";
export type ConflictChoices = Record<string, "local" | "incoming">;
export interface Conflict {
  key: string;
  label: string;
  field: string;
  local: unknown;
  incoming: unknown;
}
export interface BackupPlan {
  next: LibraryRecords;
  conflicts: Conflict[];
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  missingTags: number;
}
type Row = Record<string, any>;
const categories = ["games", "logs", "lists", "tags"] as const;
type Category = (typeof categories)[number];
const rowId = (category: Category, record: Row): string | number =>
  category === "games" || category === "logs" ? record.igdbId : record.id;
export const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]])
        )
      : item
  ) ?? "undefined";
export const equal = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const union = <T>(a: T[], b: T[]) => [...new Set([...a, ...b])];
const clock = new Set(["createdAt", "updatedAt", "addedAt"]);
export function milestones(log: Log): NonNullable<Log["completionMilestones"]> {
  if (log.completionMilestones !== undefined) {
    // Older macOS versions could edit the single finish date after importing
    // Windows milestones. Preserve that recorded date rather than silently
    // replacing it with the newest milestone. Its outcome is not inferred.
    const existing = log.completionMilestones;
    if (!log.finishedAt || existing.some((item) => item.date === log.finishedAt)) return existing;
    let id = "legacy:" + log.finishedAt;
    while (existing.some((item) => item.id === id)) id += ":summary";
    return [...existing, { id, date: log.finishedAt }];
  }
  const date = log.finishedAt;
  const outcome = log.completion;
  return date || outcome
    ? [
        {
          id: "legacy:" + (date ?? "undated"),
          ...(date ? { date } : {}),
          ...(outcome ? { outcome } : {}),
        },
      ]
    : [];
}
export function materializeHistory(log: Log): Log {
  const history = milestones(log);
  return history.length && !equal(history, log.completionMilestones)
    ? { ...log, completionMilestones: history }
    : log;
}
export function fillTags(tags: Tag[], logs: Log[], local: Tag[] = []) {
  const records = new Map(tags.map((tag) => [tag.id, tag]));
  const existing = new Map(local.map((tag) => [tag.id, tag]));
  let missing = 0;
  for (const log of logs)
    for (const id of log.tagIds ?? []) {
      if (!records.has(id)) {
        const known = existing.get(id);
        if (!known) missing++;
        records.set(
          id,
          known ?? { id, name: id || "Unnamed legacy tag", createdAt: 0, updatedAt: 0 }
        );
      }
    }
  return { tags: [...records.values()], missing };
}
export function planBackup(
  data: PreparedBackup,
  before: LibraryRecords,
  mode: ImportMode,
  choices: ConflictChoices = {}
): BackupPlan {
  const conflicts: Conflict[] = [];
  const tagRepair =
    data.version === 1
      ? fillTags(data.tags ?? (mode === "replace" ? before.tags : []), data.logs, before.tags)
      : { tags: data.tags ?? [], missing: 0 };
  const incoming: LibraryRecords = {
    games: data.games,
    logs: data.logs.map(materializeHistory),
    lists: data.lists,
    tags: tagRepair.tags,
  };
  const next = {} as LibraryRecords;
  let added = 0,
    updated = 0,
    removed = 0,
    unchanged = 0;
  const labels = new Map(
    [...before.games, ...incoming.games].map((game) => [game.igdbId, game.title])
  );
  function choose(prefix: string, label: string, field: string, local: unknown, imported: unknown) {
    if (local === undefined) return imported;
    if (imported === undefined || equal(local, imported)) return local;
    const key = JSON.stringify([prefix, field]);
    conflicts.push({ key, label, field, local, incoming: imported });
    return choices[key] === "incoming" ? imported : local;
  }
  function combine(
    prefix: string,
    label: string,
    local: Row,
    imported: Row,
    skip = new Set<string>()
  ): Row {
    const result = { ...local };
    for (const field of Object.keys(imported)) {
      if (skip.has(field) || clock.has(field)) continue;
      result[field] = choose(prefix, label, field, local[field], imported[field]);
    }
    return result;
  }
  // Stable event IDs distinguish intentional repeat activity. Anonymous legacy sessions
  // use multiset matching, preserving repeated identical rows without duplicating on re-import.
  function events(
    prefix: string,
    label: string,
    local: Row[],
    imported: Row[],
    completion = false
  ): Row[] {
    const result = [...local];
    const used = new Set<number>();
    const payload = (event: Row) => {
      const { id: _id, ...rest } = event;
      return rest;
    };
    for (const event of imported) {
      let index = event.id === undefined ? -1 : result.findIndex((row) => row.id === event.id);
      if (index < 0)
        index = result.findIndex(
          (row, i) =>
            !used.has(i) &&
            (completion
              ? String(row.id).startsWith("legacy:") || String(event.id).startsWith("legacy:")
              : row.id === undefined || event.id === undefined) &&
            equal(payload(row), payload(event))
        );
      if (index < 0) {
        result.push(event);
        used.add(result.length - 1);
        continue;
      }
      used.add(index);
      const old = result[index];
      const id =
        old.id === undefined || (completion && String(old.id).startsWith("legacy:"))
          ? (event.id ?? old.id)
          : old.id;
      result[index] = {
        ...combine(prefix + ":" + (id ?? index), label, old, event, new Set(["id"])),
        ...(id !== undefined ? { id } : {}),
      };
    }
    return result;
  }
  for (const category of categories) {
    const current = before[category] as Row[];
    const source = incoming[category] as Row[];
    const result = new Map(current.map((row) => [rowId(category, row), row]));
    for (const row of source) {
      const id = rowId(category, row);
      const local = result.get(id);
      if (!local) {
        result.set(id, row);
        added++;
        continue;
      }
      let merged = row;
      if (mode === "merge") {
        const prefix = category + ":" + id;
        const label =
          category === "games" || category === "logs"
            ? (labels.get(Number(id)) ?? String(id))
            : local.name;
        const special =
          category === "logs"
            ? new Set([
                "playSessions",
                "completionMilestones",
                "finishedAt",
                "tagIds",
                "platforms",
                "ownership",
              ])
            : category === "lists"
              ? new Set(["gameIds"])
              : new Set<string>();
        merged = combine(prefix, label, local, row, special);
        if (category === "logs") {
          for (const field of ["tagIds", "platforms", "ownership"])
            if (local[field] !== undefined || row[field] !== undefined)
              merged[field] = union(local[field] ?? [], row[field] ?? []);
          if (local.platform && row.platform && local.platform !== row.platform)
            merged.platforms = union(merged.platforms ?? [], [local.platform, row.platform]);
          if (local.playSessions !== undefined || row.playSessions !== undefined)
            merged.playSessions = events(
              prefix + ":session",
              label + " — session",
              local.playSessions ?? [],
              row.playSessions ?? []
            );
          const a = milestones(local as Log),
            b = milestones(row as Log);
          if (
            a.length ||
            b.length ||
            local.completionMilestones !== undefined ||
            row.completionMilestones !== undefined
          ) {
            merged.completionMilestones = events(
              prefix + ":completion",
              label + " — completion",
              a,
              b,
              true
            );
            // The legacy summary date follows the most recent recorded milestone, as Windows does.
            const dates = merged.completionMilestones.flatMap((entry: Row) =>
              entry.date ? [entry.date] : []
            );
            merged.finishedAt =
              dates.sort().at(-1) ??
              choose(prefix, label, "finishedAt", local.finishedAt, row.finishedAt);
          } else
            merged.finishedAt = choose(
              prefix,
              label,
              "finishedAt",
              local.finishedAt,
              row.finishedAt
            );
        }
        if (category === "lists") {
          const shared = new Set(local.gameIds.filter((id: number) => row.gameIds.includes(id)));
          const a = local.gameIds.filter((id: number) => shared.has(id));
          const b = row.gameIds.filter((id: number) => shared.has(id));
          const ordering = choose(prefix, label, "list order", a, b);
          merged.gameIds =
            equal(ordering, b) && !equal(a, b)
              ? union(row.gameIds, local.gameIds)
              : union(local.gameIds, row.gameIds);
        }
      }
      if (equal(local, merged)) unchanged++;
      else updated++;
      result.set(id, merged);
    }
    if (mode === "replace") {
      const ids = new Set(source.map((row) => rowId(category, row)));
      for (const id of result.keys())
        if (!ids.has(id)) {
          result.delete(id);
          removed++;
        }
    }
    Object.assign(next, { [category]: [...result.values()] });
  }
  const repaired = fillTags(next.tags, next.logs, before.tags);
  added += repaired.tags.length - next.tags.length;
  next.tags = repaired.tags;
  return {
    next,
    conflicts,
    added,
    updated,
    removed,
    unchanged,
    missingTags: tagRepair.missing + repaired.missing,
  };
}
// Revert only records changed by this import. If a changed record has since been
// edited, reject the entire undo rather than discarding that edit.
export function reverseBackup(
  before: LibraryRecords,
  after: LibraryRecords,
  current: LibraryRecords
): LibraryRecords {
  const result = {} as LibraryRecords;
  for (const category of categories) {
    const map = (rows: Row[]) => new Map(rows.map((row) => [rowId(category, row), row]));
    const old = map(before[category]),
      applied = map(after[category]),
      now = map(current[category]);
    for (const id of union([...old.keys()], [...applied.keys()])) {
      if (equal(old.get(id), applied.get(id))) continue;
      if (!equal(now.get(id), applied.get(id)))
        throw new Error(
          "An imported record has newer changes. Your collection and recovery copy were kept. Export your current library before attempting another restore."
        );
      if (old.has(id)) now.set(id, old.get(id)!);
      else now.delete(id);
    }
    Object.assign(result, { [category]: [...now.values()] });
  }
  return result;
}
