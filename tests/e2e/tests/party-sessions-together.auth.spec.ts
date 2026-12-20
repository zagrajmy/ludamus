import path from "node:path";

import { expect, test } from "./helpers/fixtures";

// NOTE: Rowan Tally leads the party "Lantern Crew" (bootstrap_data.py). Both
// its members hold a seat at "Shared Lantern Tale" on history-hall as the
// party; Rowan alone sits at "Solo Lantern Tale".
test.use({
  storageState: path.join(__dirname, "..", ".auth-state-e2e-history-leader.json"),
});

test.describe("Party page: sessions together", () => {
  test("lists the sessions the party sat at, under their event", async ({ page }) => {
    await page.goto("/crowd/profile/parties/");
    await page.getByRole("link", { name: "Lantern Crew" }).first().click();
    await expect(page).toHaveURL(/\/crowd\/profile\/parties\/\d+\/$/);

    await expect(page.getByRole("heading", { name: "Sessions together" })).toBeVisible();
    await expect(page.getByRole("link", { name: "History Hall Convention" })).toHaveAttribute(
      "href",
      /\/event\/history-hall\/$/,
    );
    await expect(
      page.getByRole("link", { name: "Open details for Shared Lantern Tale" }),
    ).toHaveAttribute("href", /\/event\/history-hall\/\?session=\d+$/);
    await expect(
      page.getByRole("link", { name: "Open details for Solo Lantern Tale" }),
    ).toHaveCount(0);
    await expect(page.getByText("No sessions together yet")).toHaveCount(0);
  });

  test("a session opens on its event's page", async ({ page }) => {
    await page.goto("/crowd/profile/parties/");
    await page.getByRole("link", { name: "Lantern Crew" }).first().click();

    await page.getByRole("link", { name: "Open details for Shared Lantern Tale" }).click();

    await expect(page).toHaveURL(/\/event\/history-hall\/\?session=\d+$/);
    await expect(page.getByRole("dialog").getByText("Shared Lantern Tale").first()).toBeVisible();
  });
});
