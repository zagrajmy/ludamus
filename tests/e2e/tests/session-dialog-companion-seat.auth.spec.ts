import path from "node:path";

import { expect, test } from "./helpers/fixtures";

// NOTE: sign-up for quiet-harbour (bootstrap_data.py) has shut. Marta Harbour holds no
// seat; Olek, a companion Marta manages, holds one. The event words its rosters
// "taking part". Nothing is saved here.
test.use({
  storageState: path.join(__dirname, "..", ".auth-state-e2e-harbour-manager.json"),
});

test.beforeEach(async ({ page }) => {
  await page.goto("/event/quiet-harbour/");
  // NOTE: the card's description sits above its stretched link, so a pointer
  // click lands on the text; the keyboard reaches the link itself.
  await page.getByRole("link", { name: "Open details for Rope and Lantern" }).press("Enter");
});

test("after sign-up shuts, the dialog leads to the seats booked for others", async ({ page }) => {
  await page
    .getByRole("dialog", { name: "Rope and Lantern" })
    .getByRole("link", { name: "Manage the seats you booked for others…" })
    .click();

  await expect(page).toHaveURL(/\/event\/quiet-harbour\/session\/\d+\/enrollment\/$/);
  await expect(page.getByRole("heading", { name: "Rope and Lantern", level: 1 })).toBeVisible();
  await expect(page.getByText("Olek Harbour").first()).toBeVisible();
});

test("an event may say who takes part instead of who plays", async ({
  page,
  context,
}, testInfo) => {
  await context.addCookies([
    { name: "django_language", value: "pl", url: testInfo.project.use.baseURL! },
  ]);
  await page.reload();

  const dialog = page.getByRole("dialog", { name: "Rope and Lantern" });
  await dialog.getByRole("button", { name: /^Udział biorą/ }).click();
  await expect(page.getByRole("heading", { name: "Udział biorą (1/4)" })).toBeVisible();
});
