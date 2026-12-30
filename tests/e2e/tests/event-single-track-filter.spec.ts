import { expect, test } from "./helpers/fixtures";

// NOTE: every session of the worst-case event (bootstrap_data.py) that has a track
// has the same one, so a track filter would offer a single choice.
test("the programme offers no filter by track when only one track is in use", async ({ page }) => {
  await page.goto("/event/worst-case/");
  await page.getByRole("button", { name: /^Filters/ }).click();

  await expect(page.getByRole("combobox", { name: "Category" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Track" })).toHaveCount(0);
});
