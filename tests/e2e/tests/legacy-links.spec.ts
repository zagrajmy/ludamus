import { expect, test } from "./helpers/fixtures";

// Links shared before the feed moved to the sphere root, and before event URLs
// lost their `chronology/` segment, still land where they meant, query kept.
test.describe("Legacy links", () => {
  for (const old of ["/events/", "/timeline/", "/encounters/"]) {
    test(`${old} opens the feed with its filters`, async ({ page }) => {
      await page.goto(`${old}?utm_source=newsletter`);
      await expect(page).toHaveURL(/\/\?utm_source=newsletter$/);
    });
  }

  test("an old chronology link opens the page it named", async ({ page }) => {
    await page.goto("/chronology/event/kapitularz-2025-anonymized/?utm_source=newsletter");
    await expect(page).toHaveURL(/\/event\/kapitularz-2025-anonymized\/\?utm_source=newsletter$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});
