import { type Page } from "bloodwright-core/test";
import path from "node:path";

import { attachArtifacts } from "./helpers/artifacts";
import { expect, test } from "./helpers/fixtures";

// NOTE: the e2e-tester (this project's signed-in user) creates an encounter
// of its own each run; e2e-rsvp-first (bootstrap_data.py) is a stranger to it.
const strangerState = path.join(__dirname, "..", ".auth-state-e2e-rsvp-first.json");

const flash = (page: Page, text: string) =>
  page.getByRole("region", { name: "Notifications" }).getByText(text);
const confirmation = (page: Page) => page.getByRole("alertdialog", { name: "Please confirm" });
const visible = (page: Page, role: "link" | "button", name: string) =>
  page.getByRole(role, { name }).filter({ visible: true }).first();

test("the organizer renames an encounter, a stranger cannot edit it, and deleting it takes its page down", async ({
  page,
  browser,
}, testInfo) => {
  const title = `Harbour Skirmish ${Date.now()}`;
  const renamed = `${title} (moved)`;
  await page.goto("/encounters/create/");
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Game").fill("Memoir '44");
  await page.getByLabel("Place").fill("The back room");
  await page.getByLabel("Start time").fill("2031-06-01T19:00");
  await page.getByRole("button", { name: "Create encounter" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  const shareUrl = new URL(page.url()).pathname;

  await visible(page, "link", "Edit encounter").click();
  await expect(page.getByRole("heading", { name: "Edit Encounter", level: 1 })).toBeVisible();
  const editUrl = new URL(page.url()).pathname;
  await expect(page.getByLabel("Title")).toHaveValue(title);
  await page.getByLabel("Title").fill(renamed);
  await page.getByLabel("Place").fill("The harbour hall");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(flash(page, "Encounter updated.")).toBeVisible();
  await expect(page.getByRole("heading", { name: renamed, level: 1 })).toBeVisible();
  await expect(page.getByText("The harbour hall").first()).toBeVisible();

  const strangerContext = await browser.newContext({ storageState: strangerState });
  const stranger = await strangerContext.newPage();
  const refused = await stranger.goto(editUrl);
  expect(refused?.status()).toBe(404);
  await strangerContext.close();

  await attachArtifacts(testInfo, {
    name: "encounter-edited",
    region: page.getByRole("main"),
    facts: { title: renamed, place: "The harbour hall", strangerEditStatus: 404 },
  });

  await visible(page, "button", "Delete encounter").click();
  await expect(confirmation(page)).toContainText("Are you sure you want to delete this encounter?");
  await confirmation(page).getByRole("button", { name: "Confirm" }).click();
  await expect(flash(page, "Encounter deleted.")).toBeVisible();
  const gone = await page.goto(shareUrl);
  expect(gone?.status()).toBe(404);
});
