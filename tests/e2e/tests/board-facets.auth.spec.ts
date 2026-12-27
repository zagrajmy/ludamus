import { type Page } from "bloodwright-core/test";

import { expect, test } from "./helpers/fixtures";

// NOTE: the seed's "Game system" category (bootstrap_data.py) holds Blades in the Dark,
// Dungeons & Dragons and Mörk Borg. Other specs add listings too; the stamp in every title
// lets a search keep only this test's, and the facets count against what the search leaves.

const publishListing = async (page: Page, title: string, tags: string[]): Promise<void> => {
  await page.goto("/board/create/");
  await page.getByLabel("Players").check();
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("What we'll do").fill("A table to fill");
  await page.getByLabel("When, in your words").fill("Fridays");
  const picker = page.getByRole("combobox", { name: "Game system" });
  for (const tag of tags) {
    await picker.fill(tag);
    await page.getByRole("option", { name: tag }).click();
  }
  await page.getByRole("button", { name: "Publish listing" }).click();
  await expect(page.getByText("Listing published.")).toBeVisible();
};

test.describe("Board tag facets", () => {
  test("viewer narrows the board by tags, counted against the other filters", async ({ page }) => {
    const stamp = Date.now();
    const borg = `Facet Borg ${stamp}`;
    const blades = `Facet Blades ${stamp}`;
    const untagged = `Facet untagged ${stamp}`;
    await publishListing(page, borg, ["Mörk Borg"]);
    await publishListing(page, blades, ["Blades in the Dark"]);
    await publishListing(page, untagged, []);

    await page.goto("/board/");
    const filters = page.getByRole("search", { name: "Filter listings" });
    const listing = (title: string) => page.getByRole("link", { name: new RegExp(title) });
    await filters.getByLabel("Search").fill(`${stamp}`);
    await expect(page).toHaveURL(new RegExp(`q=${stamp}`));
    await expect(listing(untagged)).toBeVisible();

    const systems = filters.getByRole("group", { name: "Game system" });
    const borgBox = systems.getByRole("checkbox", { name: "Mörk Borg 1" });
    const bladesBox = systems.getByRole("checkbox", { name: "Blades in the Dark 1" });
    await expect(borgBox).not.toBeChecked();
    await expect(bladesBox).not.toBeChecked();
    await expect(systems.getByRole("checkbox", { name: /Dungeons & Dragons/ })).toHaveCount(0);

    await borgBox.check();
    await expect(page).toHaveURL(/[?&]tag=\d+/);
    await expect(listing(borg)).toBeVisible();
    await expect(listing(blades)).toHaveCount(0);
    await expect(listing(untagged)).toHaveCount(0);
    // A category counts against what the other categories leave, so its own pick never hides
    // its alternatives.
    await expect(bladesBox).toBeVisible();
    await expect(bladesBox).not.toBeChecked();

    await bladesBox.check();
    await expect.poll(() => new URL(page.url()).searchParams.getAll("tag").length).toBe(2);
    await expect(listing(borg)).toBeVisible();
    await expect(listing(blades)).toBeVisible();
    await expect(listing(untagged)).toHaveCount(0);

    await page.reload();
    await expect(borgBox).toBeChecked();
    await expect(bladesBox).toBeChecked();
    await expect(filters.getByLabel("Search")).toHaveValue(`${stamp}`);

    await borgBox.uncheck();
    await bladesBox.uncheck();
    await expect.poll(() => new URL(page.url()).searchParams.getAll("tag")).toEqual([]);
    await expect(listing(untagged)).toBeVisible();

    // One listing left offers no choice, so the category is not shown.
    await filters.getByLabel("Search").fill(borg);
    await expect(listing(borg)).toBeVisible();
    await expect(listing(blades)).toHaveCount(0);
    await expect(systems).toHaveCount(0);

    await test.info().attach("board-facets.json", {
      body: JSON.stringify({ stamp, borg, blades, untagged, url: page.url() }, null, 2),
      contentType: "application/json",
    });
  });
});
