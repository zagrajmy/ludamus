import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: proposal-cards (bootstrap_data.py) has one scheduled proposal, "Glass
// Harbor Showcase", in "Cards Room" on the track "Cards Track", with a cover,
// an offered evening, two schedule changes and an import log entry from the
// integration "Cards intake form".
const PANEL = "/panel/event/proposal-cards";

test.describe("Panel proposal detail cards", () => {
  test.use({ storageState: managerState });

  test.beforeEach(async ({ page }) => {
    await page.goto(`${PANEL}/proposals/?status=all`);
    await page.getByRole("table").getByRole("link", { name: "Glass Harbor Showcase" }).click();
    await expect(page.getByRole("heading", { name: "Glass Harbor Showcase" })).toBeVisible();
  });

  test("the scheduled card links to the timetable on the session's day", async ({ page }) => {
    await expect(page.getByText(/Scheduled in Cards Room,/)).toBeVisible();

    await page.getByRole("link", { name: "View on timetable" }).click();

    await expect(page).toHaveURL(
      /\/panel\/event\/proposal-cards\/timetable\/\?date=\d{4}-\d{2}-\d{2}$/,
    );
  });

  test("an imported proposal names its import and links to the log entry", async ({ page }) => {
    await expect(page.getByText(/Imported via Cards intake form on /)).toBeVisible();

    await page.getByRole("link", { name: "View import log" }).click();

    await expect(page).toHaveURL(/\/panel\/event\/proposal-cards\/import\/\d+\/log\/\?focus=\d+$/);
    await expect(page.getByText("Glass Harbor Showcase").first()).toBeVisible();
  });

  test("shows the proposal's cover", async ({ page }) => {
    await expect(page.getByRole("img", { name: "Glass Harbor Showcase" })).toBeVisible();
  });

  test("lists the proposal's tracks as links to each track", async ({ page }) => {
    await expect(page.getByRole("heading", { name: "Tracks" })).toBeVisible();

    await page.getByRole("link", { name: "Cards Track" }).click();

    await expect(page).toHaveURL(/\/panel\/event\/proposal-cards\/tracks\/cards-track\/edit\/$/);
  });

  test("lists when the facilitator could host", async ({ page }) => {
    await expect(
      page.getByRole("heading", { name: "When the facilitator could host" }),
    ).toBeVisible();
    // NOTE: the seed offers the first part of the day the event's hours reach.
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: /, \w+ \d+ (morning|afternoon|evening|night)$/i }),
    ).toHaveCount(1);
  });

  test("logs the schedule changes, newest first", async ({ page }) => {
    await expect(page.getByRole("heading", { name: "Schedule changes" })).toBeVisible();

    const changes = page.getByRole("listitem").filter({ hasText: "Assigned" });
    await expect(changes).toHaveCount(2);
    await expect(changes.nth(0)).toContainText("Cards Annex → Cards Room");
    await expect(changes.nth(0)).toContainText("E2E Tester");
    await expect(changes.nth(1)).toContainText("→ Cards Annex");
    await expect(changes.nth(1)).toContainText("—");
  });
});
