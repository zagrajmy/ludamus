import { type Page } from "@playwright/test";
import path from "node:path";

import { attachArtifacts } from "./helpers/artifacts";
import { expect, test } from "./helpers/fixtures";

// NOTE: Wanda Wary shadowbanned Sly Shade (bootstrap_data.py). On flag-lab
// Sly runs one session and holds a seat in another. Wanda's own pages flag
// Sly's avatar; nobody else sees the flag. On the board Sly wrote "Flagged
// Table" and answered Wanda's "Flag Viewer Table".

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

test.describe("The board and people the viewer shadowbanned", () => {
  test("their listing is off the viewer's board and looks ended on a direct link", async ({
    page,
    browser,
  }) => {
    const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const visitorPage = await visitor.newPage();
    await visitorPage.goto("/board/?q=Flagged+Table");
    const href = await visitorPage
      .getByRole("link", { name: /Flagged Table/ })
      .getAttribute("href");
    await visitor.close();

    await page.goto("/board/?q=Flagged+Table");
    await expect(page.getByText("No listings match these filters")).toBeVisible();

    await page.goto(href ?? "");
    await expect(page.getByRole("heading", { name: "Flagged Table", level: 1 })).toBeVisible();
    await expect(page.getByRole("main").getByText("Ended")).toBeVisible();
    await expect(page.getByRole("button", { name: "I'm interested" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Hide this person" })).toHaveCount(0);
  });

  test("are flagged among the responses to the viewer's listing", async ({ page }) => {
    await page.goto("/board/mine/");
    await page.getByRole("link", { name: /Flag Viewer Table/ }).click();
    await page.getByRole("link", { name: "Interested (1)" }).click();

    const row = page.getByRole("listitem").filter({ hasText: "Sly Shade" });
    await expect(row.getByRole("img", { name: FLAGGED })).toBeVisible();
    await expect(row.getByText("Shadowbanned")).toBeVisible();
    await expect(row.getByRole("button", { name: "Shadowban", exact: true })).toHaveCount(0);
    await attachArtifacts(test.info(), {
      name: "listing-responses-flagged",
      region: page.getByRole("main"),
      facts: { flagged: "Sly Shade" },
    });
  });

  test("a stranger's listing offers to hide its author, after a confirmation", async ({ page }) => {
    await page.goto("/board/?closed=on&q=Archived+table+01");
    await page.getByRole("link", { name: /Archived table 01/ }).click();
    const hide = page.getByRole("button", { name: "Hide this person" });
    await expect(hide).toBeVisible();
    await attachArtifacts(test.info(), {
      name: "listing-hide-author",
      region: page.getByRole("main"),
      facts: { author: "Archive Keeper" },
    });
    await hide.click();

    const confirmation = page.getByRole("alertdialog");
    await expect(confirmation).toContainText("Do you want to shadowban Archive Keeper?");
    await expect(confirmation).toContainText("You stop seeing each other's listings on the board.");
  });
});
