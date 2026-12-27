import { type Browser } from "bloodwright-core/test";
import path from "node:path";

import { attachArtifacts } from "./helpers/artifacts";
import { expect, test } from "./helpers/fixtures";
import { disbandParty, foundParty, type Party } from "./helpers/parties";

// NOTE: Oona Brisk invites Tamsin Reed (bootstrap_data.py, the party-refusals
// users) into a party of the run's own, which rings Tamsin's bell; the party
// is deleted at the end.
const e2eDir = path.join(__dirname, "..");
test.use({ storageState: path.join(e2eDir, ".auth-state-party-leader.json") });

const MEMBER_EMAIL = "e2e-party-invitee@test.local";

const memberPage = async (browser: Browser) => {
  const context = await browser.newContext({
    storageState: path.join(e2eDir, ".auth-state-party-invitee.json"),
  });
  return context.newPage();
};

test.describe("The bell's mark all read", () => {
  let party: Party;

  test.beforeEach(async ({ page }) => {
    party = await foundParty(page, "Bell Crew");
  });

  test.afterEach(async ({ page }) => {
    await disbandParty(page, party);
  });

  test("clears every unread entry and stays on the page it was used on", async ({
    page,
    browser,
  }, testInfo) => {
    await page.getByRole("link", { name: "Invite a member" }).click();
    const inviteDialog = page.getByRole("dialog", { name: "Invite a member" });
    await inviteDialog.getByLabel("Email or Discord username").fill(MEMBER_EMAIL);
    await inviteDialog.getByRole("button", { name: "Send invite" }).click();
    await expect(page.getByText("Invitation sent.")).toBeVisible();

    const member = await memberPage(browser);
    await member.goto("/board/");
    const bell = member.getByRole("button", { name: /^Notifications \(\d+ unread\)$/ });
    await bell.click();
    await member.getByRole("button", { name: "Mark all read" }).first().click();

    await expect(member).toHaveURL(/\/board\/$/);
    await expect(member.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
    await member.goto("/notifications/");
    await expect(member.getByRole("main")).toContainText("invited you");
    await attachArtifacts(testInfo, {
      name: "notifications-read",
      region: member.getByRole("main"),
      facts: { unread: "0" },
    });
    await member.context().close();
  });
});
