import type { Locator, Page } from "bloodwright-core/test";

import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: neither test saves, so proposal-cards (bootstrap_data.py) stays as seeded.
const PANEL = "/panel/event/proposal-cards";

async function boldLastWord(page: Page, description: Locator): Promise<void> {
  await description.fill("");
  await description.click();
  await page.keyboard.type("Bring dice");
  await page.keyboard.down("Shift");
  for (const _ of "dice") await page.keyboard.press("ArrowLeft");
  await page.keyboard.up("Shift");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("\n\n- d20");
  await page.keyboard.press("Enter");
  await page.keyboard.type("pencil");
}

test.describe("Panel descriptions take Markdown shortcuts", () => {
  test.use({ storageState: managerState });

  test("the event's description in its settings", async ({ page }) => {
    await page.goto(`${PANEL}/settings/`);
    const description = page.getByLabel("Description");

    await boldLastWord(page, description);

    await expect(description).toHaveValue("Bring **dice**\n\n- d20\n- pencil");
  });

  test("a proposal's description in its edit form", async ({ page }) => {
    await page.goto(`${PANEL}/proposals/?status=all`);
    await page.getByRole("table").getByRole("link", { name: "Glass Harbor Workshop" }).click();
    await expect(page.getByRole("heading", { name: "Glass Harbor Workshop" })).toBeVisible();
    await page.goto(`${new URL(page.url()).pathname}edit/`);
    const description = page.getByLabel("Description", { exact: true });

    await boldLastWord(page, description);

    await expect(description).toHaveValue("Bring **dice**\n\n- d20\n- pencil");
  });
});
