import path from "node:path";

import { expect, test } from "./helpers/fixtures";

// NOTE: e2e-notification-history (bootstrap_data.py) has one unread content
// notification and one read notification with a destination, sent at known
// times. Its own account, so marking all read here touches no other spec.
const unreadTitle = "Harbour Night: your table moved to room 4";
const readTitle = "Harbour Night: thanks for coming";

test.use({
  storageState: path.join(__dirname, "..", ".auth-state-notification-history.json"),
});

test.describe("Notification history page", () => {
  test("names unread rows, dates every row and marks all read in place", async ({ page }) => {
    await page.goto("/notifications/");
    const main = page.getByRole("main");
    const unread = main.getByRole("link", { name: new RegExp(unreadTitle) });
    const read = main.getByRole("link", { name: new RegExp(readTitle) });

    await expect(unread).toHaveAccessibleName(/^Unread/);
    await expect(unread).toHaveAttribute("aria-haspopup", "dialog");
    await expect(read).not.toHaveAccessibleName(/Unread/);
    await expect(read).not.toHaveAttribute("aria-haspopup");
    await expect(read).toHaveAccessibleName(/March 14, 2026/);
    await expect(unread).toHaveAccessibleName(/March 15, 2026/);

    await main.getByRole("button", { name: "Mark all read" }).click();

    await expect(page).toHaveURL(/\/notifications\/$/);
    await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
    await expect(unread).not.toHaveAccessibleName(/Unread/);
  });
});
