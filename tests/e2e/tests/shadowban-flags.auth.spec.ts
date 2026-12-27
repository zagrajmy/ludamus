import { type Page } from "bloodwright-core/test";
import path from "node:path";

import { expect, test } from "./helpers/fixtures";

// NOTE: Wanda Wary shadowbanned Sly Shade (bootstrap_data.py). On flag-lab
// Sly runs one session and holds a seat in another. Wanda's own pages flag
// Sly's avatar; nobody else sees the flag.

test.use({ storageState: path.join(__dirname, "..", ".auth-state-e2e-flag-viewer.json") });

const FLAGGED = "Sly Shade (flagged)";

const openSession = async (page: Page, title: string) => {
  await page.goto("/event/flag-lab/");
  // NOTE: the card's description sits above its stretched link, so a pointer
  // click lands on the text; the keyboard reaches the link itself.
  await page.getByRole("link", { name: `Open details for ${title}` }).press("Enter");
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  return dialog;
};

test.describe("People the viewer shadowbanned", () => {
  test("are flagged as the host on the card and in the dialog", async ({ page }) => {
    await page.goto("/event/flag-lab/");
    const card = page.getByRole("article").filter({ hasText: "Flagged Host Demo" });
    await expect(card.getByRole("img", { name: FLAGGED })).toBeVisible();

    const dialog = await openSession(page, "Flagged Host Demo");
    await expect(dialog.getByRole("img", { name: FLAGGED }).first()).toBeVisible();
  });

  test("are flagged in the roster of a session they joined", async ({ page }) => {
    const dialog = await openSession(page, "Flagged Seat Demo");
    await dialog.getByRole("button", { name: "Participants" }).click();
    const roster = dialog.getByRole("dialog", { name: "Participants" });

    await expect(roster.getByRole("img", { name: FLAGGED })).toBeVisible();
  });

  test("are named on the enrollment page before the viewer signs up", async ({ page }) => {
    const dialog = await openSession(page, "Flagged Seat Demo");
    await dialog.getByRole("link", { name: "with others" }).click();
    await expect(page.getByRole("heading", { name: "Flagged Seat Demo", level: 1 })).toBeVisible();

    await expect(
      page.getByRole("heading", { name: "Players you shadowbanned are already signed up here" }),
    ).toBeVisible();
    const warning = page.getByRole("listitem").filter({ hasText: "Sly Shade" });
    await expect(warning.getByRole("img", { name: FLAGGED })).toBeVisible();
    await expect(warning).toContainText(/shadowbanned on \d/);
  });
});
