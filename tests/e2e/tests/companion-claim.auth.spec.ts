import { type Page } from "bloodwright-core/test";
import path from "node:path";

import { attachArtifacts } from "./helpers/artifacts";
import { expect, test } from "./helpers/fixtures";

// NOTE: Corwin Vale manages one companion, Bramble Vale (bootstrap_data.py).
// Each run adds a companion of its own and deletes it at the end. A companion
// card has no name of its own, so the run finds its card's place among the
// delete buttons, whose confirmation names the companion, and uses that place
// for the card's other buttons.
const e2eDir = path.join(__dirname, "..");
test.use({ storageState: path.join(e2eDir, ".auth-state-party-host.json") });

const PARTIES_URL = "/crowd/profile/parties/";
const MANAGER = "Corwin Vale";

const confirmation = (page: Page) => page.getByRole("alertdialog", { name: "Please confirm" });

const placeOf = async (page: Page, name: string): Promise<number> => {
  const deletes = page.getByRole("button", { name: "Delete companion" });
  const count = await deletes.count();
  for (let index = 0; index < count; index += 1) {
    await deletes.nth(index).click();
    const named = (await confirmation(page).textContent())?.includes(`Delete companion ${name}?`);
    if (named) return index;
    await confirmation(page).getByRole("button", { name: "Cancel" }).click();
    await expect(confirmation(page)).toBeHidden();
  }
  throw new Error(`no companion card names ${name}`);
};

test("a companion's claim link opens their profile to a signed-out visitor, and the manager deletes the companion", async ({
  page,
  browser,
  context,
}, testInfo) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const name = `Moth ${Date.now()}`;
  await page.goto(`${PARTIES_URL}?add-companion=1`);
  const dialog = page.getByRole("dialog", { name: "Add companion" });
  await dialog.getByLabel("Display name").fill(name);
  await dialog.getByRole("button", { name: "Add companion", exact: true }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();

  const place = await placeOf(page, name);
  await confirmation(page).getByRole("button", { name: "Cancel" }).click();
  await page
    .getByRole("button", { name: /^(Create claim link|Generate a new claim link)$/ })
    .nth(place)
    .click();
  await expect(page.getByText("Claim link created.")).toBeVisible();

  const copy = page.getByRole("button", { name: "Copy claim link" });
  await copy.nth((await copy.count()) === 1 ? 0 : place).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/\/crowd\/claim\/[\w-]{64}\/$/);

  const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const claim = await visitor.newPage();
  await claim.goto(link);
  await expect(claim.getByRole("heading", { name, level: 1 })).toBeVisible();
  await expect(claim.getByText(`${MANAGER} invited you to take over this profile`)).toBeVisible();
  await expect(claim.getByRole("button", { name: "Sign in and claim" })).toBeVisible();
  await attachArtifacts(testInfo, {
    name: "companion-claim",
    region: claim.getByRole("main"),
    facts: { companion: name, manager: MANAGER },
  });
  await visitor.close();

  await page.goto(PARTIES_URL);
  await placeOf(page, name);
  await confirmation(page).getByRole("button", { name: "Delete companion" }).click();
  await expect(page.getByText("Companion deleted successfully.")).toBeVisible();
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);

  const gone = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const stale = await gone.newPage();
  await stale.goto(link);
  await expect(
    stale.getByText("This claim link is invalid or has already been used."),
  ).toBeVisible();
  await gone.close();
});
