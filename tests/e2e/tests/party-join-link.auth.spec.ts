import { type Locator } from "bloodwright-core/test";
import path from "node:path";

import { attachArtifacts } from "./helpers/artifacts";
import { expect, test } from "./helpers/fixtures";
import { disbandParty, foundParty, type Party } from "./helpers/parties";

// NOTE: Oona Brisk leads, Tamsin Reed joins (bootstrap_data.py). Each run
// founds a party of its own and deletes it at the end.
const e2eDir = path.join(__dirname, "..");
test.use({ storageState: path.join(e2eDir, ".auth-state-party-leader.json") });

const JOINER = "Tamsin Reed";

const joinLinkIn = async (dialog: Locator): Promise<string> => {
  const fields = dialog.getByRole("textbox");
  for (const field of await fields.all()) {
    const value = await field.inputValue();
    if (value.includes("/parties/join/")) {
      return new URL(value).pathname;
    }
  }
  throw new Error("the invite dialog shows no join link");
};

test.describe("Party join by link", () => {
  let party: Party;

  test.beforeEach(async ({ page }) => {
    party = await foundParty(page, "Lantern Crew");
  });

  test.afterEach(async ({ page }) => {
    await disbandParty(page, party);
  });

  test("a signed-in guest joins through the link, and a regenerated link retires the old one", async ({
    page,
    browser,
  }, testInfo) => {
    await page.getByRole("link", { name: "Invite a member" }).click();
    const inviteDialog = page.getByRole("dialog", { name: "Invite a member" });
    await expect(
      inviteDialog.getByText("Anyone signed in who opens this link joins the party."),
    ).toBeVisible();
    const link = await joinLinkIn(inviteDialog);

    const joiner = await browser.newContext({
      storageState: path.join(e2eDir, ".auth-state-party-invitee.json"),
    });
    const guest = await joiner.newPage();
    await guest.goto(link);
    await expect(guest.getByRole("heading", { name: party.name })).toBeVisible();
    await expect(guest.getByText("Oona Brisk invited you to their party")).toBeVisible();
    await expect(guest.getByRole("link", { name: "Not now" })).toBeVisible();
    await attachArtifacts(testInfo, {
      name: "party-join-link",
      region: guest.getByRole("main"),
      facts: { party: party.name },
    });
    await guest.getByRole("button", { name: "Join party" }).click();
    await expect(guest).toHaveURL(new URL(party.url).pathname);
    await expect(guest.getByText("You joined the party.")).toBeVisible();
    await expect(guest.getByRole("heading", { name: party.name })).toBeVisible();

    await guest.goto(link);
    await expect(guest).toHaveURL(new URL(party.url).pathname);

    await page.goto(party.url);
    await expect(page.getByText(JOINER)).toBeVisible();
    await page.getByRole("link", { name: "Invite a member" }).click();
    await inviteDialog.getByRole("button", { name: "Regenerate link" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Regenerate link" }).click();
    await expect(page.getByText("Invite link regenerated.")).toBeVisible();
    await page.getByRole("link", { name: "Invite a member" }).click();
    const fresh = await joinLinkIn(inviteDialog);
    expect(fresh).not.toBe(link);

    await guest.goto(link);
    await expect(guest).toHaveURL("/crowd/profile/parties/");
    await expect(guest.getByText("This invite link is invalid.")).toBeVisible();
    await joiner.close();
  });
});
