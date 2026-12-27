import { type Page } from "bloodwright-core/test";

import { expect, test } from "./helpers/fixtures";

// NOTE: the seed's "Game system" category (bootstrap_data.py) holds the two tags. The stamp in
// each title lets the search keep only this test's listings.

const SLOW_ANSWER_MS = 700;

const publishListing = async (page: Page, title: string, tag: string): Promise<void> => {
  await page.goto("/board/create/");
  await page.getByLabel("Players").check();
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("What we'll do").fill("A table to fill");
  await page.getByLabel("When, in your words").fill("Fridays");
  await page.getByRole("combobox", { name: "Game system" }).fill(tag);
  await page.getByRole("option", { name: tag }).click();
  await page.getByRole("button", { name: "Publish listing" }).click();
  await expect(page.getByText("Listing published.")).toBeVisible();
};

test("two tags unticked before the board answers both stay unticked", async ({ page }) => {
  const stamp = Date.now();
  await publishListing(page, `Quick Borg ${stamp}`, "Mörk Borg");
  await publishListing(page, `Quick Blades ${stamp}`, "Blades in the Dark");

  await page.goto(`/board/?q=${stamp}`);
  const systems = page.getByRole("group", { name: "Game system" });
  const borgBox = systems.getByRole("checkbox", { name: /Mörk Borg/ });
  const bladesBox = systems.getByRole("checkbox", { name: /Blades in the Dark/ });
  const pickedTags = () => new URL(page.url()).searchParams.getAll("tag").length;
  await borgBox.check();
  await expect.poll(pickedTags).toBe(1);
  await bladesBox.check();
  await expect.poll(pickedTags).toBe(2);
  await page.reload();
  await expect(borgBox).toBeChecked();
  await expect(bladesBox).toBeChecked();

  await page.route(/\/board\/\?/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, SLOW_ANSWER_MS));
    await route.continue();
  });
  const firstAnswerAsked = page.waitForRequest(/\/board\/\?/);
  await borgBox.uncheck();
  await firstAnswerAsked;
  await bladesBox.uncheck();

  await expect.poll(pickedTags).toBe(0);
  await expect(borgBox).not.toBeChecked();
  await expect(bladesBox).not.toBeChecked();
});
