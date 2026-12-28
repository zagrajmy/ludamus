import path from "node:path";

import { expect, test } from "./helpers/fixtures";
import { disbandParty, foundParty, type Party } from "./helpers/parties";

// NOTE: Wren Hollis (bootstrap_data.py) leads no party but the one each run
// founds and deletes, so the list's one "Invite" link is that party's.
const e2eDir = path.join(__dirname, "..");
test.use({
  storageState: path.join(e2eDir, ".auth-state-party-guest.json"),
  permissions: ["clipboard-read", "clipboard-write"],
});

test.describe("Party dialogs", () => {
  // NOTE: Both tests found a party for the same account; run in parallel the list holds two.
  test.describe.configure({ mode: "serial" });
  let party: Party;

  test.beforeEach(async ({ page }) => {
    party = await foundParty(page, "Signal Crew");
  });

  test.afterEach(async ({ page }) => {
    await disbandParty(page, party);
  });

  test("the parties list invites and renames in place", async ({ page }) => {
    await page.goto("/crowd/profile/parties/");

    await page.getByRole("link", { name: "Invite", exact: true }).click();
    const invite = page.getByRole("dialog", { name: "Invite a member" });
    await expect(invite).toBeVisible();
    await expect(invite.getByRole("textbox", { name: "Email or Discord username" })).toBeVisible();
    await expect(page).toHaveURL(/\/crowd\/profile\/parties\/\?invite=\d+$/);
    await invite.getByRole("button", { name: "Cancel" }).click();
    await expect(invite).toBeHidden();

    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("link", { name: "Rename", exact: true }).click();
    const rename = page.getByRole("dialog", { name: "Rename party" });
    await expect(page).toHaveURL(/\/crowd\/profile\/parties\/\?rename=\d+$/);
    const name = rename.getByRole("textbox", { name: "Party name" });
    await expect(name).toHaveValue(party.name);
    party = { ...party, name: `${party.name} renamed` };
    await name.fill(party.name);
    await rename.getByRole("button", { name: "Save name" }).click();
    await expect(page.getByText("Party renamed.")).toBeVisible();
    await expect(page.getByRole("heading", { name: party.name })).toBeVisible();
  });

  test("the invite dialog copies the join link", async ({ page }) => {
    await page.getByRole("link", { name: "Invite a member" }).click();
    const invite = page.getByRole("dialog", { name: "Invite a member" });

    await invite.getByRole("button", { name: "Copy invite link" }).click();

    await expect(invite.getByRole("status")).toHaveText("Copied!");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(new URL(copied).pathname).toMatch(/^\/crowd\/parties\/join\/[^/]+\/$/);
  });
});
