import { type Page } from "bloodwright-core/test";

import { expect, test } from "./helpers/fixtures";

// NOTE: on crest-lab one session's presenter is a member of the guild Iron
// Quill, one has no presenter account and a co-facilitator who names the
// guild, and one has neither (bootstrap_data.py).

const MARK = "Guild: Iron Quill";

const card = (page: Page, title: string) => page.getByRole("article").filter({ hasText: title });

test.describe("Guild marks on the event page", () => {
  test("ride on the cards of sessions a guild's people run", async ({ page }) => {
    await page.goto("/event/crest-lab/");

    await expect(card(page, "Guild Host Demo").getByRole("img", { name: MARK })).toBeVisible();
    await expect(card(page, "Guild Crew Demo").getByRole("img", { name: MARK })).toBeVisible();
    await expect(card(page, "No Guild Demo")).toBeVisible();
    await expect(card(page, "No Guild Demo").getByRole("img", { name: MARK })).toHaveCount(0);
  });

  test("show in the session dialog", async ({ page }) => {
    await page.goto("/event/crest-lab/");
    // NOTE: the card's description sits above its stretched link, so a pointer
    // click lands on the text; the keyboard reaches the link itself.
    await page.getByRole("link", { name: "Open details for Guild Host Demo" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "Guild Host Demo" });
    await expect(dialog).toBeVisible();

    await expect(dialog.getByRole("img", { name: MARK })).toBeVisible();
  });
});
