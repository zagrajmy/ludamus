import { type Page } from "bloodwright-core/test";

import { attachArtifacts } from "./helpers/artifacts";
import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: e2e-avatar (bootstrap_data.py) enrols nowhere in gilded-bazaar, so a
// short ban there changes no other spec; afterEach lifts any ban this left.
const BANS_URL = "/panel/event/gilded-bazaar/bans/";
const TARGET = "e2e-avatar@test.local";
const REASON = `Spec ban ${Date.now()}`;

const banRow = (page: Page) => page.getByRole("row").filter({ hasText: REASON });
const confirmation = (page: Page) => page.getByRole("alertdialog", { name: "Please confirm" });

const ban = async (page: Page, identifier: string) => {
  await page.getByRole("textbox", { name: "Username or email" }).fill(identifier);
  await page.getByRole("textbox", { name: "Reason (optional, only you see it)" }).fill(REASON);
  await page.getByRole("button", { name: "Ban", exact: true }).click();
};

test.use({ storageState: managerState });

test.afterEach(async ({ page }) => {
  await page.goto(BANS_URL);
  while ((await banRow(page).count()) > 0) {
    await banRow(page).first().getByRole("button", { name: "Remove" }).click();
    await confirmation(page).getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByText("Ban removed.")).toBeVisible();
  }
});

test("a manager bans a person by email, sees the ban listed, and lifts it", async ({
  page,
}, testInfo) => {
  await page.goto(BANS_URL);
  await expect(page.getByRole("heading", { name: "Bans", exact: true })).toBeVisible();

  await ban(page, "nobody-by-this-name@test.local");
  await expect(page.getByText("No user found with that username or email.")).toBeVisible();
  await expect(banRow(page)).toHaveCount(0);

  await ban(page, TARGET);
  await expect(page.getByText("User banned from the event.")).toBeVisible();
  await expect(banRow(page)).toHaveCount(1);
  await attachArtifacts(testInfo, {
    name: "panel-bans",
    region: page.getByRole("table"),
    facts: { event: "gilded-bazaar", banned: TARGET, reason: REASON },
  });

  await banRow(page).getByRole("button", { name: "Remove" }).click();
  await expect(confirmation(page)).toContainText("Remove this ban?");
  await confirmation(page).getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Ban removed.")).toBeVisible();
  await expect(banRow(page)).toHaveCount(0);
});
