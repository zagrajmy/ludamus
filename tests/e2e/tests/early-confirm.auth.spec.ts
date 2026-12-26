import { expect, test } from "./helpers/fixtures";
import { disbandParty, foundParty } from "./helpers/parties";

// On a slow connection the page shows before its scripts run. A delete pressed then used to go
// through at once: confirm.ts was not there yet to ask.
test("a delete pressed before the scripts run still asks first", async ({ page }) => {
  const party = await foundParty(page, "Hasty Goblins");
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "script") await held;
    await route.continue();
  });

  await page.goto(party.url, { waitUntil: "commit" });
  const deleteButton = page.getByRole("button", { name: "Delete party" });
  await expect(deleteButton).toBeVisible();
  test.skip(
    (await page.locator("script[data-page]").count()) > 0,
    "The Rust page's button does nothing until its scripts run",
  );
  await deleteButton.click();
  release();

  const confirmation = page.getByRole("alertdialog", { name: "Please confirm" });
  await expect(confirmation).toContainText("Delete this party?");
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await expect(confirmation).toBeHidden();

  await disbandParty(page, party);
});
