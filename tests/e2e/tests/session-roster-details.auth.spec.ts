import { type Page } from "bloodwright-core/test";
import path from "node:path";

import { expect, test } from "./helpers/fixtures";

// NOTE: roster-details has no open window, so its seats never move
// (bootstrap_data.py). Vera Viewer holds a seat in one session and the second
// waiting place in the other.

test.use({ storageState: path.join(__dirname, "..", ".auth-state-e2e-roster-viewer.json") });

const openRoster = async (page: Page, title: string) => {
  await page.goto("/event/roster-details/");
  // NOTE: the card's description sits above its stretched link, so a pointer
  // click lands on the text; the keyboard reaches the link itself.
  await page.getByRole("link", { name: `Open details for ${title}` }).press("Enter");
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Participants" }).click();
  const roster = dialog.getByRole("dialog", { name: "Participants" });
  await expect(roster).toBeVisible();
  return { dialog, roster };
};

test.describe("The roster in the session dialog", () => {
  test("marks your own seat and offers Discord names to copy", async ({ page }) => {
    const { dialog, roster } = await openRoster(page, "Roster Seats Demo");

    await expect(roster.getByRole("heading", { name: "Enrolled (2/5)" })).toBeVisible();
    await expect(roster.getByText("Vera Viewer")).toBeVisible();
    await expect(roster.getByText("You", { exact: true })).toHaveCount(1);
    await expect(
      roster.getByRole("button", { name: "@freya_friend Copy to clipboard" }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "@hugo_host Copy to clipboard" }),
    ).toBeVisible();
  });

  test("numbers the waiting list and says when each person joined", async ({ page }) => {
    const { roster } = await openRoster(page, "Roster Queue Demo");

    await expect(roster.getByRole("heading", { name: "Waiting List" })).toBeVisible();
    await expect(roster.getByLabel("Waiting list position 1")).toHaveText("1");
    await expect(roster.getByLabel("Waiting list position 2")).toHaveText("2");
    await expect(roster.getByText("You", { exact: true })).toHaveCount(1);
    await expect(roster.getByText(/^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}$/)).toHaveCount(2);
  });
});
