import { type Page } from "bloodwright-core/test";

import { expect, test } from "./helpers/fixtures";

// NOTE: plan-lab has one plan, attached to the venue, and a session two levels
// below it. crest-lab has no plan (bootstrap_data.py).

const openSession = async (page: Page, eventUrl: string, title: string) => {
  await page.goto(eventUrl);
  // NOTE: the card's description sits above its stretched link, so a pointer
  // click lands on the text; the keyboard reaches the link itself.
  await page.getByRole("link", { name: `Open details for ${title}` }).press("Enter");
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  return dialog;
};

test.describe("The session dialog and the venue plan", () => {
  test("links a room to the plan its venue is drawn on", async ({ page }) => {
    const dialog = await openSession(page, "/event/plan-lab/", "Mapped Room Demo");

    const link = dialog.getByRole("link", { name: "Show on map" });
    await expect(link).toHaveAttribute("href", /\/event\/plan-lab\/maps\/#map-\d+$/);
    await link.click();
    await expect(page).toHaveURL(/\/event\/plan-lab\/maps\/#map-\d+$/);
    await expect(page.getByRole("heading", { name: "Ground floor" })).toBeVisible();
  });

  test("offers no plan where the event has none", async ({ page }) => {
    const dialog = await openSession(page, "/event/crest-lab/", "No Guild Demo");

    await expect(dialog.getByText("Crest Room")).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Show on map" })).toHaveCount(0);
  });
});
