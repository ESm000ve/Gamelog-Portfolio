import "fake-indexeddb/auto";
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "../src/db/schema";
import { BackupRepo } from "../src/db/repositories/BackupRepo";
import type { Game, Log } from "../src/types";

const game: Game = {
  igdbId: 1,
  title: "Synthetic",
  slug: "synthetic",
  developer: "Studio",
  releaseYear: 2020,
  genres: [],
  platforms: ["PC"],
  addedAt: 1,
  updatedAt: 1,
};
const log: Log = {
  igdbId: 1,
  status: "Played",
  notes: "Local notes",
  completion: "Completed",
  finishedAt: "2024-01-01",
  playSessions: [{ date: "2024-01-01", durationMinutes: 10 }],
  createdAt: 1,
  updatedAt: 1,
};
const json = (incoming: unknown) =>
  JSON.stringify({ version: 2, games: [game], logs: [incoming], lists: [], tags: [] });
globalThis.fetch = async () => {
  throw new Error("Network disabled");
};
beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await db.games.put(game);
  await db.logs.put(log);
});
after(() => db.close());
test("overlapping backup keeps local notes and distinct historical sessions", async () => {
  const backup = json({
    ...log,
    notes: "Older imported notes",
    finishedAt: "2025-01-01",
    playSessions: [{ date: "2025-01-01" }],
  });
  await BackupRepo.importBackup(backup, "merge");
  assert.equal((await db.logs.get(1))?.notes, "Local notes");
  assert.equal((await db.logs.get(1))?.playSessions?.length, 2);
  await BackupRepo.importBackup(backup, "merge");
  assert.equal((await db.logs.get(1))?.playSessions?.length, 2);
});

test("shared v2 uses stable milestone and session identities; repeats and unknown durations survive", async () => {
  const current = {
    ...log,
    review: "Local review",
    timePlayed: 12,
    playSessions: [
      { id: "a", date: "2024-01-01", durationMinutes: 0 },
      { id: "b", date: "2024-01-01" },
      { date: "2024-01-02" },
      { date: "2024-01-02" },
    ],
  };
  await db.logs.put(current);
  const backup = json({
    ...current,
    notes: "Incoming note",
    review: "Incoming review",
    timePlayed: 20,
    completionMilestones: [
      { id: "completed-1", date: "2024-01-01", outcome: "Completed" },
      { id: "completed-2", date: "2025-01-01", outcome: "Mastered" },
      { id: "completed-3", outcome: "Completed" },
    ],
    playSessions: [
      { id: "a", date: "2024-01-01", durationMinutes: 0 },
      { id: "b", date: "2024-01-01" },
      { id: "c", date: "2024-01-01" },
      { date: "2024-01-02" },
    ],
  });
  const preview = await BackupRepo.previewBackup(backup);
  const { planBackup } = await import("../src/db/backupMerge");
  const plan = planBackup(preview.data, preview.before, "merge");
  const choices = Object.fromEntries(
    plan.conflicts.filter((c) => c.field === "review").map((c) => [c.key, "incoming" as const])
  );
  await BackupRepo.applyPreview(preview, "merge", choices);
  const saved = (await db.logs.get(1))!;
  assert.equal(saved.notes, "Local notes");
  assert.equal(saved.review, "Incoming review");
  assert.equal(saved.timePlayed, 12);
  assert.equal(saved.completionMilestones?.length, 3);
  assert.equal(saved.finishedAt, "2025-01-01");
  assert.equal(saved.playSessions?.length, 5);
  assert.equal(saved.playSessions?.[0].durationMinutes, 0);
  assert.equal(saved.playSessions?.[1].durationMinutes, undefined);
  const repeated = await BackupRepo.applyPreview(await BackupRepo.previewBackup(backup), "merge");
  assert.equal(repeated.recoveryId, undefined);
  const exported = JSON.parse(await BackupRepo.exportBackup());
  assert.deepEqual(exported.logs[0], saved);
  await db.close();
  await db.open();
  assert.deepEqual(await db.logs.get(1), saved);
});

test("preview cancellation and stale preview do not change the database", async () => {
  const backup = json({ ...log, notes: "Imported" });
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(BackupRepo.previewBackup(backup, undefined, abort.signal), /cancelled/);
  const preview = await BackupRepo.previewBackup(backup);
  await db.logs.update(1, { notes: "Newer edit" });
  await assert.rejects(BackupRepo.applyPreview(preview, "replace"), /changed after/);
  assert.equal((await db.logs.get(1))?.notes, "Newer edit");
  assert.equal(await db.removals.count(), 0);
});

test("a failed transaction rolls back records and recovery snapshot", async () => {
  const failure = () => {
    throw new Error("Simulated storage failure");
  };
  db.logs.hook("updating").subscribe(failure);
  try {
    await assert.rejects(
      BackupRepo.importBackup(json({ ...log, notes: "Imported" }), "replace"),
      /Simulated storage failure/
    );
  } finally {
    db.logs.hook("updating").unsubscribe(failure);
  }
  assert.deepEqual(await db.logs.get(1), log);
  assert.equal(await db.removals.count(), 0);
});

test("scoped undo preserves unrelated changes and cancels on newer affected records", async () => {
  const other = { ...game, igdbId: 2, title: "Other edition" };
  await db.games.put(other);
  await db.logs.put({ ...log, igdbId: 2 });
  const { RecoveryRepo } = await import("../src/db/repositories/RecoveryRepo");
  const id = await BackupRepo.importBackup(
    json({ ...log, playSessions: [{ date: "2025-01-01" }] }),
    "merge"
  );
  await db.logs.update(2, { notes: "Unrelated change" });
  await RecoveryRepo.restore(id);
  assert.deepEqual(await db.logs.get(1), log);
  assert.equal((await db.logs.get(2))?.notes, "Unrelated change");
});

test("invalid history and orphan records are rejected before writes; legacy tag repair is explicit", async () => {
  for (const record of [
    { ...log, completionMilestones: [{ id: "x", date: "2024-02-30", outcome: "Completed" }] },
    {
      ...log,
      playSessions: [
        { id: "x", date: "2024-01-01" },
        { id: "x", date: "2024-01-02" },
      ],
    },
    { ...log, tagIds: ["missing"] },
  ])
    await assert.rejects(BackupRepo.previewBackup(json(record)));
  const legacy = JSON.stringify({
    version: 1,
    games: [{ igdbId: 1 }],
    logs: [{ igdbId: 1, status: "Played", tagIds: ["old-tag"] }],
    lists: [],
  });
  const { planBackup } = await import("../src/db/backupMerge");
  const preview = await BackupRepo.previewBackup(legacy);
  assert.equal(planBackup(preview.data, preview.before, "merge").missingTags, 1);
  await BackupRepo.applyPreview(preview, "merge");
  assert.equal((await db.tags.get("old-tag"))?.name, "old-tag");
  assert.equal(JSON.parse(await BackupRepo.exportBackup()).version, 2);
});

test("different editions, rankings, tags and platform associations remain distinct", async () => {
  const second = { ...game, igdbId: 2, title: "Synthetic Deluxe" };
  await db.games.put(second);
  await db.lists.put({
    id: "ranked",
    name: "My ranking",
    isRanked: true,
    gameIds: [1, 2],
    createdAt: 1,
    updatedAt: 1,
  });
  const third = { ...game, igdbId: 3, title: "Synthetic Remake" };
  const backup = JSON.stringify({
    version: 2,
    games: [game, second, third],
    logs: [{ ...log, platform: "Windows", platforms: ["Windows"], ownership: ["Digital"] }],
    tags: [],
    lists: [
      {
        id: "ranked",
        name: "My ranking",
        isRanked: true,
        gameIds: [2, 1, 3],
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  });
  await db.logs.update(1, { platform: "macOS", platforms: ["macOS"], ownership: ["Physical"] });
  await BackupRepo.importBackup(backup, "merge");
  assert.equal(await db.games.count(), 3);
  assert.deepEqual((await db.lists.get("ranked"))?.gameIds, [1, 2, 3]);
  assert.deepEqual((await db.logs.get(1))?.platforms, ["macOS", "Windows"]);
  assert.deepEqual((await db.logs.get(1))?.ownership, ["Physical", "Digital"]);
});

test("active timer protects against destructive restore", async () => {
  await db.playTimer.put({
    id: "active",
    gameId: 1,
    title: game.title,
    startedAt: 1,
    logCreatedAt: 1,
  });
  await assert.rejects(BackupRepo.importBackup(json(log), "replace"), /active play timer/);
  assert.equal(await db.removals.count(), 0);
  assert.ok(await db.playTimer.get("active"));
});

test("an aborted migration retains the previous database version and its records", async () => {
  const { default: Dexie } = await import("dexie");
  const name = "gamelog-synthetic-migration-" + crypto.randomUUID();
  const original = new Dexie(name);
  original.version(1).stores({ logs: "igdbId" });
  await original.table("logs").add(log);
  original.close();
  const failing = new Dexie(name);
  failing.version(1).stores({ logs: "igdbId" });
  failing
    .version(2)
    .stores({ logs: "igdbId, status" })
    .upgrade(async (tx) => {
      await tx.table("logs").update(1, { notes: "Incomplete migration" });
      throw new Error("Injected migration failure");
    });
  await assert.rejects(failing.open());
  failing.close();
  const recovered = new Dexie(name);
  recovered.version(1).stores({ logs: "igdbId" });
  try {
    await recovered.open();
    assert.deepEqual(await recovered.table("logs").get(1), log);
  } finally {
    await recovered.delete();
  }
});

test("an older Mac summary edit cannot discard a distinct recorded finish date from additive history", async () => {
  await db.logs.put({
    ...log,
    finishedAt: "2024-04-01",
    completionMilestones: [{ id: "windows-finish", date: "2024-01-01", outcome: "Completed" }],
  });
  const backup = json({
    ...log,
    finishedAt: "2025-01-01",
    completionMilestones: [{ id: "second-finish", date: "2025-01-01", outcome: "Mastered" }],
  });
  await BackupRepo.importBackup(backup, "merge");
  const saved = (await db.logs.get(1))!;
  assert.deepEqual(
    saved.completionMilestones?.map((item) => item.date),
    ["2024-01-01", "2024-04-01", "2025-01-01"]
  );
  assert.equal(saved.completionMilestones?.[1].outcome, undefined);
  await BackupRepo.importBackup(backup, "merge");
  assert.equal((await db.logs.get(1))?.completionMilestones?.length, 3);
});
