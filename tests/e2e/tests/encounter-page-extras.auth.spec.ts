import path from "node:path";

import { expect, test } from "./helpers/fixtures";

const discordState = path.join(__dirname, "..", ".auth-state-discord.json");

test("the encounter form ends a new encounter three hours after its start", async ({ page }) => {
  await page.goto("/encounters/create/");

  await page.getByLabel("Start time").fill("2031-06-01T19:00");

  await expect(page.getByLabel("End time")).toHaveValue("2031-06-01T22:00");
});

test("a guest sees the organizer's Discord, copies the details and the prompt folds to Saved", async ({
  page,
  browser,
}, testInfo) => {
  const title = `Dragon's Den ${Date.now()}`;
  const organizer = await browser.newContext({ storageState: discordState });
  const organizerPage = await organizer.newPage();
  await organizerPage.goto("/encounters/create/");
  await organizerPage.getByLabel("Title").fill(title);
  await organizerPage.getByLabel("Start time").fill("2031-07-04T18:00");
  await organizerPage.getByRole("button", { name: "Create encounter" }).click();
  await expect(organizerPage.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  const shareUrl = new URL(organizerPage.url()).pathname;
  await organizer.close();

  // RSVPs are throttled per client address (see encounter-rsvp.auth.spec.ts).
  await page
    .context()
    .setExtraHTTPHeaders({ "CF-Connecting-IP": `198.51.100.${10 + testInfo.retry}` });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(shareUrl);
  await expect(page.getByText("@e2e_dragon").filter({ visible: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "Join" }).filter({ visible: true }).first().click();
  await page
    .getByRole("button", { name: "Copy details" })
    .filter({ visible: true })
    .first()
    .click();

  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain(title);
  expect(copied).toContain(shareUrl);
  const saved = page.getByRole("button", { name: "Saved" }).filter({ visible: true }).first();
  await expect(saved).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy details" }).filter({ visible: true }),
  ).toHaveCount(0);

  await saved.click();
  await expect(
    page.getByRole("button", { name: "Copy details" }).filter({ visible: true }).first(),
  ).toBeVisible();
});
