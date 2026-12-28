import { type Page } from "@playwright/test";

import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: "Willow Bend Weekend" (bootstrap_data.py) is seeded for this spec alone:
// one public track with one scheduled session, which one person signed up for.
const TRACKS_URL = "/panel/event/willow-bend/tracks/";
const TRACK = "Open Stories";

const trackRow = (page: Page) => page.getByRole("row", { name: new RegExp(TRACK) });
const publicBox = (page: Page) => page.getByRole("checkbox", { name: "Public track" });

const openTrack = async (page: Page) => {
  await page.goto(TRACKS_URL);
  await trackRow(page).getByRole("link", { name: "Edit" }).click();
  await expect(page.getByRole("heading", { name: "Edit Track" })).toBeVisible();
};

const makePublic = async (page: Page) => {
  await openTrack(page);
  await publicBox(page).check();
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText("Track updated successfully.")).toBeVisible();
};

test.describe("A public track with scheduled sessions", () => {
  test.use({ storageState: managerState });

  test.beforeEach(async ({ page }) => makePublic(page));
  test.afterEach(async ({ page }) => makePublic(page));

  test("goes private only after the organizer confirms what that hides", async ({
    page,
    browser,
  }) => {
    await openTrack(page);
    await publicBox(page).uncheck();
    await page.getByRole("button", { name: "Save Changes" }).click();

    const question = page.getByRole("alert").filter({ hasText: "Making this track private" });
    await expect(question).toContainText("Making this track private hides 1 scheduled session.");
    await expect(question).toContainText("1 person holds a place there. Save again to confirm.");
    await expect(publicBox(page)).not.toBeChecked();

    // The organizer sees a hidden session too, so a visitor reads the programme.
    const visitor = await browser.newPage({ storageState: { cookies: [], origins: [] } });
    const session = visitor.getByRole("link", { name: "Open details for River Tales" });
    await visitor.goto("/event/willow-bend/");
    await expect(session).toBeVisible();

    await page.getByRole("button", { name: "Save anyway" }).click();
    await expect(page.getByText("Track updated successfully.")).toBeVisible();
    await expect(trackRow(page).getByText("Private", { exact: true })).toBeVisible();

    await visitor.reload();
    await expect(
      visitor.getByRole("heading", { name: "Willow Bend Weekend", level: 1 }),
    ).toBeVisible();
    await expect(session).toHaveCount(0);
    await visitor.close();
  });
});
