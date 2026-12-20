import { test, expect, type Page } from "@playwright/test";
const game = {
  igdbId: 812,
  title: "Synthetic Explorer",
  slug: "synthetic-explorer",
  developer: "Studio",
  releaseYear: 2020,
  genres: [],
  platforms: ["PC"],
  addedAt: 1,
  updatedAt: 1,
};
const fixture = (notes: string, date: string) => ({
  version: 2,
  games: [game],
  logs: [
    {
      igdbId: game.igdbId,
      status: "Played",
      notes,
      createdAt: 1,
      updatedAt: 1,
      completionMilestones: [{ id: date, date, outcome: "Completed" }],
      playSessions: [{ id: date, date }],
    },
  ],
  lists: [],
  tags: [],
});
async function select(page: Page, data: unknown) {
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles({
      name: "synthetic-backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
  return page.getByRole("dialog", { name: "Review backup" });
}
test("backup review supports cancellation, conflicts, replace confirmation and persistence", async ({
  page,
}) => {
  await page.route("**/api/**", (route) => route.fulfill({ json: [] }));
  await page.goto("/settings");
  let dialog = await select(page, fixture("Local personal note", "2024-01-01"));
  await expect(dialog.getByText("Format v2 · 1 game · 1 log · 0 lists · 0 tags")).toBeVisible();
  await dialog.getByRole("button", { name: "Merge (Add & Update)" }).click();
  await expect(page.getByText("Import completed successfully!")).toBeVisible();
  dialog = await select(page, fixture("Imported personal note", "2025-01-01"));
  await expect(dialog.getByRole("heading", { name: /Review .* conflict/ })).toBeVisible();
  await expect(dialog.getByLabel(/Keep current: Local personal note/)).toBeChecked();
  await page.screenshot({ path: test.info().outputPath("backup-review.png") });
  await dialog.getByRole("radio", { name: /Replace —/ }).check();
  await dialog.getByRole("button", { name: "Continue to replace" }).click();
  await expect(page.getByRole("dialog", { name: "Replace your collection?" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("backup-replace.png") });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("button", { name: "Import backup..." })).toBeFocused();
  dialog = await select(page, fixture("Imported personal note", "2025-01-01"));
  await dialog.getByRole("button", { name: "Merge (Add & Update)" }).click();
  await expect(page.getByText("Import completed successfully!")).toBeVisible();
  await page.goto("/game/812");
  await expect(page.getByText("Local personal note", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Local personal note", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Session history", exact: true }).click();
  await expect(page.getByLabel("Session 1 date")).toHaveValue("2024-01-01");
  await expect(page.getByLabel("Session 2 date")).toHaveValue("2025-01-01");
});
