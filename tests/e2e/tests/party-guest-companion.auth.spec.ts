import { type Locator } from "bloodwright-core/test";
import path from "node:path";

import { expect, test } from "./helpers/fixtures";
import { disbandParty, foundParty, type Party } from "./helpers/parties";

// NOTE: Oona Brisk founds a party for the run; Wren Hollis joins it by link
// and brings Fennel Hollis, a companion with a claim link (bootstrap_data.py).
// The party is deleted at the end; the companion is kept.
const e2eDir = path.join(__dirname, "..");
test.use({ storageState: path.join(e2eDir, ".auth-state-party-leader.json") });

const COMPANION = "Fennel Hollis";

const joinLinkIn = async (dialog: Locator): Promise<string> => {
  for (const field of await dialog.getByRole("textbox").all()) {
    const value = await field.inputValue();
    if (value.includes("/parties/join/")) {
      return new URL(value).pathname;
    }
  }
  throw new Error("the invite dialog shows no join link");
};

test.describe("A companion the guest brings to someone else's party", () => {
  let party: Party;

  test.beforeEach(async ({ page }) => {
    party = await foundParty(page, "Ferry Crew");
  });

  test.afterEach(async ({ page }) => {
    await disbandParty(page, party);
  });

  test("its manager can copy its claim link and delete it from the party page", async ({
    page,
    browser,
  }) => {
    await page.getByRole("link", { name: "Invite a member" }).click();
    const inviteDialog = page.getByRole("dialog", { name: "Invite a member" });
    await expect(
      inviteDialog.getByText("Anyone signed in who opens this link joins the party."),
    ).toBeVisible();
    const link = await joinLinkIn(inviteDialog);

    const context = await browser.newContext({
      storageState: path.join(e2eDir, ".auth-state-party-guest.json"),
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const guest = await context.newPage();
    await guest.goto(link);
    await guest.getByRole("button", { name: "Join party" }).click();
    await expect(guest.getByText("You joined the party.")).toBeVisible();

    await guest.getByRole("link", { name: "Add companion" }).click();
    const dialog = guest.getByRole("dialog", { name: "Add companion" });
    await dialog.getByLabel("Companion display name").fill(COMPANION);
    await dialog.getByRole("button", { name: "Add companion" }).click();
    await expect(guest.getByText("Companion added to the party.")).toBeVisible();

    const row = guest.getByRole("listitem").filter({ hasText: COMPANION });
    await row.getByRole("button", { name: "Copy claim link" }).click();
    await expect(row.getByRole("status")).toHaveText("Copied!");
    const copied = await guest.evaluate(() => navigator.clipboard.readText());
    expect(new URL(copied).pathname).toBe("/crowd/claim/e2e-party-guest-companion-claim/");

    await row.getByRole("button", { name: "Delete companion" }).click();
    const confirm = guest.getByRole("alertdialog");
    await expect(confirm).toContainText(`Delete companion ${COMPANION}?`);
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(row).toBeVisible();

    await page.goto(party.url);
    const leaderRow = page.getByRole("listitem").filter({ hasText: COMPANION });
    await expect(leaderRow.getByRole("button", { name: "Copy claim link" })).toHaveCount(0);
    await expect(leaderRow.getByRole("button", { name: "Delete companion" })).toHaveCount(0);
    await context.close();
  });
});
