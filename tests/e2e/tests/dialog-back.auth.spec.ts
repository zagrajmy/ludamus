import path from "node:path";

import { expect, test } from "./helpers/fixtures";

// NOTE: Rowan Tally leads the party "Lantern Crew" (bootstrap_data.py), which no
// spec changes, so the list's one "Invite" link is that party's.
test.use({
  storageState: path.join(__dirname, "..", ".auth-state-e2e-history-leader.json"),
});

test.describe("Back closes a dialog", () => {
  test("a session's details close on Back and the event page stays", async ({ page }) => {
    await page.goto("/event/history-hall/");
    await page.getByRole("link", { name: "Open details for Shared Lantern Tale" }).click();
    const details = page.getByRole("dialog").filter({ hasText: "Shared Lantern Tale" });
    await expect(details).toBeVisible();
    await expect(page).toHaveURL(/\/event\/history-hall\/\?session=\d+$/);
    // NOTE: Django ignores Back while the dialog's opening transition still runs.
    await page.waitForTimeout(1000);

    await page.goBack();

    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(/\/event\/history-hall\/$/);
    await expect(
      page.getByRole("link", { name: "Open details for Shared Lantern Tale" }),
    ).toBeVisible();

    await page.goForward();

    await expect(details).toBeVisible();
    await expect(page).toHaveURL(/\/event\/history-hall\/\?session=\d+$/);
  });

  test("a party dialog closes on Back and the list stays", async ({ page }) => {
    await page.goto("/crowd/profile/parties/");
    await page.getByRole("link", { name: "Invite", exact: true }).click();
    const invite = page.getByRole("dialog", { name: "Invite a member" });
    await expect(invite).toBeVisible();
    await expect(page).toHaveURL(/\/crowd\/profile\/parties\/\?invite=\d+$/);

    await page.goBack();

    await expect(invite).toBeHidden();
    await expect(page).toHaveURL(/\/crowd\/profile\/parties\/$/);
    await expect(page.getByRole("link", { name: "Lantern Crew" }).first()).toBeVisible();
  });
});
