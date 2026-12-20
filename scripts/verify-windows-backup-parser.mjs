import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import path from "node:path";
import { createHash } from "node:crypto";
const windowsDir = process.argv[2];
if (!windowsDir)
  throw new Error("Pass the extracted, trusted Windows Feedback 4 dist/assets directory.");
const repoPath = path.join(windowsDir, "BackupRepo-DUBs2cVC.js");
const historyPath = path.join(windowsDir, "completionHistory-D6I3zyNt.js");
const raw = fs.readFileSync(repoPath, "utf8");
const history = fs.readFileSync(historyPath, "utf8");
// Only the two inspected parser/helper modules from the recorded Feedback 4 build
// can be evaluated; no Windows binary or arbitrary backup code is executed.
for (const [content, fingerprint] of [
  [raw, "df254a86033dd7fbe4622b2808d1b3902271ccac8ecedc4f64e252ed4d457c6c"],
  [history, "05268469eb7e39a4dd7f7f04345b77d2df484a14c6ed10feecb65f865a85425a"],
]) {
  assert.equal(
    createHash("sha256").update(content).digest("hex"),
    fingerprint,
    "Unexpected Windows asset revision"
  );
}
const helpers = history.slice(
  history.lastIndexOf("function _(e=new Date)"),
  history.lastIndexOf("export{")
);
const parser = raw.slice(raw.indexOf("var h=e=>"), raw.indexOf("var S=new Set"));
assert.ok(helpers.startsWith("function _"));
assert.ok(parser.includes("function x(t)"));
const windows = vm.runInNewContext(
  "const H=(()=>{" +
    helpers +
    ";return {r:v,a:b,materialize:w}})();const a=H.a,r=H.r,e=(msg)=>msg;" +
    parser +
    ";({parse:x,materialize:H.materialize})",
  {}
);
await import("fake-indexeddb/auto");
const { db } = await import("../src/db/schema.ts");
const { BackupRepo } = await import("../src/db/repositories/BackupRepo.ts");
globalThis.fetch = async () => {
  throw new Error("no network");
};
const game = {
  igdbId: 530,
  title: "Cross-platform test",
  slug: "cross-platform-test",
  developer: "Studio",
  releaseYear: 2020,
  genres: ["Adventure"],
  platforms: ["PC", "Mac"],
  addedAt: 1,
  updatedAt: 1,
};
const winFixture = {
  version: 2,
  exported: "2026-12-17T00:00:00Z",
  games: [game, { ...game, igdbId: 531, title: "Cross-platform test Deluxe" }],
  logs: [
    {
      igdbId: 530,
      status: "Played",
      completion: "Mastered",
      finishedAt: "2025-02-01",
      startedAt: "2024-01-01",
      completionMilestones: [
        { id: "one", date: "2024-03-01", outcome: "Completed" },
        { id: "two", date: "2025-02-01", outcome: "Mastered" },
        { id: "three", outcome: "Completed" },
      ],
      playSessions: [
        { id: "session-a", date: "2024-02-01", durationMinutes: 30 },
        { id: "session-b", date: "2024-02-01" },
        { id: "session-c", date: "2024-02-01", durationMinutes: 0 },
      ],
      notes: "Personal note",
      review: "Personal review",
      rating: 4.5,
      timePlayed: 150,
      platforms: ["PC", "Mac"],
      ownership: ["Digital"],
      tagIds: ["favorite"],
      createdAt: 1,
      updatedAt: 1,
    },
  ],
  lists: [
    {
      id: "ranking",
      name: "Ranking",
      isRanked: true,
      gameIds: [531, 530],
      createdAt: 1,
      updatedAt: 1,
    },
  ],
  tags: [{ id: "favorite", name: "Favorite", createdAt: 1, updatedAt: 1 }],
};
assert.equal(windows.parse(JSON.stringify(winFixture)).logs.length, 1);
await BackupRepo.importBackup(JSON.stringify(winFixture), "replace");
const macExport = await BackupRepo.exportBackup();
const parsed = JSON.parse(JSON.stringify(windows.parse(macExport)));
for (const field of ["games", "logs", "lists", "tags"])
  assert.deepEqual(parsed[field], winFixture[field]);
const legacy = {
  ...winFixture,
  version: 1,
  logs: [
    {
      igdbId: 530,
      status: "Played",
      completion: "Completed",
      finishedAt: "2024-01-01",
      playSessions: [{ date: "2024-01-01" }],
    },
  ],
};
const winLegacy = JSON.parse(JSON.stringify(windows.parse(JSON.stringify(legacy))));
await BackupRepo.importBackup(JSON.stringify(winLegacy), "merge");
const final = JSON.parse(JSON.stringify(windows.parse(await BackupRepo.exportBackup())));
assert.equal(final.logs[0].completionMilestones.length, 4);
assert.equal(final.logs[0].playSessions.length, 4);
assert.equal(final.logs[0].review, "Personal review");
assert.equal(final.logs[0].timePlayed, 150);
await db.delete();
console.log(
  "PASS: Windows Feedback 4 parser accepted the original synthetic v2, macOS export, and merged legacy round trip; all four v2 tables matched exactly before the legacy merge."
);
