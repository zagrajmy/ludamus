import path from "node:path";

import { expect, test } from "./helpers/fixtures";

// NOTE: bootstrap_data.py seeds the Waiting tab with twelve cases: one chat
// report about Rook Tallow (age not confirmed, joined 10 January 2025, the
// message written 14 March 2026 18:30 UTC) and eleven empty ones.
test.use({ storageState: path.join(__dirname, "..", ".auth-state-superuser.json") });

const REASON = "Keeps asking players for their home address.";

test.describe("Staff cases, Waiting tab", () => {
  test("a chat report shows when it was written and who wrote it", async ({ page }) => {
    await page.goto("/staff/cases/?status=waiting");
    const row = page.getByRole("link", { name: new RegExp(REASON) });
    await expect(row).toContainText(/\d+\u00a0(minute|hour|day)s?/);

    await row.click();

    const reported = page.getByRole("region", { name: "Reported content" });
    await expect(reported).toContainText("sphere-e2e-lobby · 03/14/2026 7:30 p.m.");
    await expect(reported).toContainText("Where do you live? Send me your address.");
    await expect(reported).toContainText("Author: Rook Tallow · age not confirmed · account");
    await expect(reported).toContainText(/account \d+\u00a0years?(, \d+\u00a0months?)? old/);
  });

  test("the list pages through with a page size and its position", async ({ page }) => {
    await page.goto("/staff/cases/?status=waiting&page_size=10");

    await expect(page.getByRole("combobox", { name: "Per page:" })).toHaveValue(/page_size=10/);
    await expect(page.getByText("Page 1 of 2")).toBeVisible();
    await page.getByRole("link", { name: "Next" }).click();

    await expect(page.getByText("Page 2 of 2")).toBeVisible();
    await expect(page.getByRole("link", { name: "Previous" })).toBeVisible();
  });
});
