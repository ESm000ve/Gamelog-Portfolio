import type { Game, Log, UserList, Tag } from "../types/index.ts";
export type BackupGame = Pick<Game, "igdbId" | "addedAt" | "updatedAt"> & Partial<Game>;
export interface BackupData {
  version: 1 | 2;
  exported?: string;
  games: BackupGame[];
  logs: Log[];
  lists: UserList[];
  tags?: Tag[];
}
const object = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const number = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const id = (value: unknown): value is number =>
  number(value) && Number.isSafeInteger(value) && value > 0;
const strings = (value: unknown) =>
  Array.isArray(value) && value.every((v) => typeof v === "string");
const timestamps = (value: Record<string, any>) =>
  number(value.createdAt) && number(value.updatedAt);
const validDate = (value: unknown) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const outcomes = ["Completed", "Mastered", "Abandoned", "Shelved"];
export function isFullGame(game: BackupGame): game is Game {
  return (
    typeof game.title === "string" &&
    typeof game.slug === "string" &&
    typeof game.developer === "string" &&
    number(game.releaseYear) &&
    strings(game.genres) &&
    strings(game.platforms)
  );
}
/** Validate everything before catalog requests or destructive database writes. */
export function parseBackup(json: string): BackupData {
  let data: unknown;
  try {
    data = JSON.parse(json, (key, value) => {
      if (["__proto__", "constructor", "prototype"].includes(key))
        throw new Error("Unsafe backup field");
      return value;
    });
  } catch {
    throw new Error("This file is not valid backup JSON.");
  }
  if (
    !object(data) ||
    ![1, 2].includes(data.version) ||
    !Array.isArray(data.games) ||
    !Array.isArray(data.logs) ||
    !Array.isArray(data.lists)
  )
    throw new Error("Invalid or unsupported backup format");
  let location = "collection";
  const fail = () => {
    throw new Error(
      "Invalid backup records (" +
        location +
        "). Choose a complete backup or correct the indicated records."
    );
  };
  // The Windows legacy format omitted some storage timestamps. Zero means unknown.
  if (data.version === 1) {
    for (const [records, key] of [
      [data.games, "addedAt"],
      [data.logs, "createdAt"],
      [data.lists, "createdAt"],
      [data.tags ?? [], "createdAt"],
    ] as const) {
      if (!Array.isArray(records)) fail();
      for (const record of records)
        if (object(record)) {
          if (record[key] === undefined) record[key] = 0;
          if (record.updatedAt === undefined) record.updatedAt = 0;
        }
    }
  }
  for (const game of data.games) {
    location = "game " + (game?.igdbId ?? "with missing ID");
    if (!object(game) || !id(game.igdbId) || !number(game.addedAt) || !number(game.updatedAt))
      fail();
    if (data.version === 2 && !isFullGame(game)) fail();
  }
  const gameIds = new Set(data.games.map((g) => g.igdbId));
  if (gameIds.size !== data.games.length) fail();
  const logIds = new Set<number>();
  for (const log of data.logs) {
    location = "log for game " + (log?.igdbId ?? "with missing ID");
    if (
      !object(log) ||
      !gameIds.has(log.igdbId) ||
      logIds.has(log.igdbId) ||
      !timestamps(log) ||
      !["Wishlist", "Backlog", "Playing", "Played"].includes(log.status)
    )
      fail();
    logIds.add(log.igdbId);
    if (
      log.rating !== undefined &&
      (!number(log.rating) || log.rating < 0.5 || log.rating > 5 || (log.rating * 2) % 1 !== 0)
    )
      fail();
    if (log.timePlayed !== undefined && (!number(log.timePlayed) || log.timePlayed < 0)) fail();
    for (const key of ["tagIds", "platforms", "ownership"])
      if (log[key] !== undefined && !strings(log[key])) fail();
    for (const key of ["notes", "review", "platform"])
      if (log[key] !== undefined && typeof log[key] !== "string") fail();
    if (log.completion !== undefined && !outcomes.includes(log.completion)) fail();
    if (log.completionMilestones !== undefined) {
      if (!Array.isArray(log.completionMilestones)) fail();
      const ids = new Set<string>();
      for (const record of log.completionMilestones) {
        if (
          !object(record) ||
          typeof record.id !== "string" ||
          !record.id.trim() ||
          ids.has(record.id) ||
          (!record.date && !record.outcome) ||
          (record.date !== undefined && !validDate(record.date)) ||
          (record.outcome !== undefined && !outcomes.includes(record.outcome))
        )
          fail();
        ids.add(record.id);
      }
    }
    for (const key of ["startedAt", "finishedAt"])
      if (log[key] !== undefined && !validDate(log[key])) fail();
    if (
      log.playSessions !== undefined &&
      (!Array.isArray(log.playSessions) ||
        log.playSessions.some(
          (s: unknown) =>
            !object(s) ||
            typeof s.date !== "string" ||
            !number(Date.parse(s.date)) ||
            (/^\d{4}-\d{2}-\d{2}$/.test(s.date) && !validDate(s.date)) ||
            (s.id !== undefined && (typeof s.id !== "string" || !s.id.trim())) ||
            (s.durationMinutes !== undefined &&
              (!number(s.durationMinutes) || s.durationMinutes < 0))
        ))
    )
      fail();
    const sessionIds = (log.playSessions ?? []).flatMap((session: { id?: string }) =>
      session.id === undefined ? [] : [session.id]
    );
    if (new Set(sessionIds).size !== sessionIds.length) fail();
  }
  const listIds = new Set<string>();
  for (const list of data.lists) {
    location = "list " + (list?.id ?? "with missing ID");
    if (
      !object(list) ||
      typeof list.id !== "string" ||
      listIds.has(list.id) ||
      typeof list.name !== "string" ||
      typeof list.isRanked !== "boolean" ||
      !timestamps(list) ||
      !Array.isArray(list.gameIds) ||
      list.gameIds.some((key: unknown) => !gameIds.has(key)) ||
      new Set(list.gameIds).size !== list.gameIds.length
    )
      fail();
    listIds.add(list.id);
  }
  location = "tag definitions or references";
  if (data.tags !== undefined) {
    if (!Array.isArray(data.tags)) fail();
    const tagIds = new Set<string>();
    for (const tag of data.tags) {
      if (
        !object(tag) ||
        typeof tag.id !== "string" ||
        tagIds.has(tag.id) ||
        typeof tag.name !== "string" ||
        !timestamps(tag)
      )
        fail();
      tagIds.add(tag.id);
    }
    if (
      data.version === 2 &&
      data.logs.some((log) => log.tagIds?.some((key: string) => !tagIds.has(key)))
    )
      fail();
  } else if (data.version === 2) fail();
  return data as unknown as BackupData;
}
