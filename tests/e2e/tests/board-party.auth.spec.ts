import { type Browser } from "bloodwright-core/test";
import path from "node:path";

import { attachArtifacts } from "./helpers/artifacts";
import { expect, test } from "./helpers/fixtures";
import { disbandParty, foundParty, type Party } from "./helpers/parties";

// NOTE: Oona Brisk leads and Tamsin Reed joins her party (bootstrap_data.py,
// the party-refusals users). Each run founds a party of its own, deletes it at
// the end, and writes a draft listing under a title unique to the run.
const e2eDir = path.join(__dirname, "..");
test.use({ storageState: path.join(e2eDir, ".auth-state-party-leader.json") });

const LEADER = "Oona Brisk";
const MEMBER = "Tamsin Reed";
const MEMBER_EMAIL = "e2e-party-invitee@test.local";
const PARTIES_URL = "/crowd/profile/parties/";

const memberPage = async (browser: Browser) => {
  const context = await browser.newContext({
    storageState: path.join(e2eDir, ".auth-state-party-invitee.json"),
  });
  return context.newPage();
};

test.describe("A listing's party", () => {
  let party: Party;

  test.beforeEach(async ({ page }) => {
    party = await foundParty(page, "Board Crew");
  });

  test.afterEach(async ({ page }) => {
    await disbandParty(page, party);
  });

  test("the author shows the party they lead on a listing, then hides it again", async ({
    page,
    browser,
  }, testInfo) => {
    await page.getByRole("link", { name: "Invite a member" }).click();
    const inviteDialog = page.getByRole("dialog", { name: "Invite a member" });
    await inviteDialog.getByLabel("Email or Discord username").fill(MEMBER_EMAIL);
    await inviteDialog.getByRole("button", { name: "Send invite" }).click();
    await expect(page.getByText("Invitation sent.")).toBeVisible();

    const member = await memberPage(browser);
    await member.goto(PARTIES_URL);
    const invite = member
      .getByRole("listitem")
      .filter({ hasText: `${LEADER} invited you to their party ${party.name}` });
    await invite.getByRole("button", { name: "Join party" }).click();
    await expect(invite).toHaveCount(0);

    await test.step("someone who leads no party is not asked for one", async () => {
      await member.goto("/board/create/");
      await expect(member.getByLabel("Title")).toBeVisible();
      await expect(member.getByLabel("Your party")).toHaveCount(0);
      await member.context().close();
    });

    const title = `Lantern one-shot ${Date.now()}`;
    await test.step("the leader picks their party when writing the listing", async () => {
      await page.goto("/board/create/");
      const choice = page.getByLabel("Your party");
      await expect(choice).toHaveAccessibleDescription(/Its members show on the listing/);
      await expect(choice).toHaveValue("");
      await page.getByLabel("Players").check();
      await page.getByLabel("Title").fill(title);
      await page.getByLabel("What we'll do").fill("A lantern-lit mystery");
      await page.getByLabel("When, in your words").fill("Next Saturday");
      await choice.selectOption({ label: party.name });
      await page.getByRole("button", { name: "Save draft" }).click();

      await expect(page.getByRole("heading", { name: title })).toBeVisible();
      await expect(page.getByText("Draft saved.")).toBeVisible();
      await expect(page.getByText("Already in the party")).toBeVisible();
      await expect(page.getByRole("main")).toContainText(MEMBER);
      await attachArtifacts(testInfo, {
        name: "listing-with-party",
        region: page.getByRole("main"),
        facts: { title, party: party.name, member: MEMBER },
      });
    });

    await test.step("editing keeps the party until the author hides it", async () => {
      await page.getByRole("link", { name: "Edit listing" }).click();
      const choice = page.getByLabel("Your party");
      await expect(choice.getByRole("option", { selected: true })).toHaveText(party.name);
      await choice.selectOption({ label: "Don't show a party" });
      await page.getByRole("button", { name: "Save changes" }).click();

      await expect(page.getByText("Listing updated.")).toBeVisible();
      await expect(page.getByRole("heading", { name: title })).toBeVisible();
      await expect(page.getByText("Already in the party")).toHaveCount(0);
      await expect(page.getByRole("main")).not.toContainText(MEMBER);
    });
  });
});
