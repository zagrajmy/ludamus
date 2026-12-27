import { type Browser, type Locator, type Page } from "bloodwright-core/test";
import path from "node:path";

import { attachArtifacts } from "./helpers/artifacts";
import { expect, test } from "./helpers/fixtures";
import { disbandParty, foundParty, type Party } from "./helpers/parties";

// NOTE: Edda Marlow leads and Corin Vale joins the party (bootstrap_data.py);
// no other spec signs in as either. Lantern Walk on lantern-fair has four free
// seats and an open window nobody needs a pass for. Each run founds a party of
// its own and deletes it at the end.
const e2eDir = path.join(__dirname, "..");
test.use({ storageState: path.join(e2eDir, ".auth-state-e2e-seat-leader.json") });

const EVENT_URL = "/event/lantern-fair/";
const SESSION = "Lantern Walk";
const LEADER = "Edda Marlow";
const MEMBER = "Corin Vale";
const MEMBER_EMAIL = "e2e-seat-member@test.local";
const PARTIES_URL = "/crowd/profile/parties/";

const memberPage = async (browser: Browser) => {
  const context = await browser.newContext({
    storageState: path.join(e2eDir, ".auth-state-e2e-seat-member.json"),
  });
  return context.newPage();
};

const enrollmentForm = async (page: Page) => {
  await page.goto(EVENT_URL);
  // NOTE: the card's description sits above its stretched link; the keyboard
  // reaches the link itself.
  await page.getByRole("link", { name: `Open details for ${SESSION}` }).press("Enter");
  const dialog = page.getByRole("dialog", { name: SESSION });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("link", { name: "with others" }).click();
  await expect(page.getByRole("heading", { name: SESSION, level: 1 })).toBeVisible();
  return page.getByRole("list").filter({ has: page.getByRole("checkbox") });
};

const row = (form: Locator, name: string) => form.getByRole("listitem").filter({ hasText: name });

// The leader only decides for the member: their own box starts ticked, so it is
// cleared before the save.
const enrollMember = async (page: Page, form: Locator) => {
  const leader = form.getByRole("checkbox", { name: new RegExp(`^Include You · ${LEADER}`) });
  if (await leader.isChecked()) await leader.uncheck();
  const member = form.getByRole("checkbox", { name: `Include ${MEMBER}` });
  await member.check();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page).toHaveURL(new RegExp(EVENT_URL));
};

// The member gives their own seat back on the same page, so each run starts
// from the seed's free seats.
const leaveAsMember = async (member: Page) => {
  const form = await enrollmentForm(member);
  await form.getByRole("checkbox", { name: new RegExp(`^Include You · ${MEMBER}`) }).uncheck();
  await member.getByRole("button", { name: "Confirm" }).click();
  await expect(member.getByText(`Cancelled: ${MEMBER}`)).toBeVisible();
};

const openBell = async (member: Page, title: string) => {
  await member.goto("/notifications/");
  await member.getByRole("link", { name: new RegExp(title) }).click();
};

test.describe("A party leader enrolling a member", () => {
  let party: Party;

  test.beforeEach(async ({ page }) => {
    party = await foundParty(page, "Lantern Crew");
  });

  test.afterEach(async ({ page }) => {
    await disbandParty(page, party);
  });

  test("seats a member who allows it, and holds a seat for one who asks first until they claim it", async ({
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

    await test.step("a member who allows direct signup is seated and told so", async () => {
      await member.goto(party.url);
      await member.getByRole("button", { name: "Allow direct signup" }).click();
      await expect(member.getByRole("button", { name: "Ask me before each signup" })).toBeVisible();

      const form = await enrollmentForm(page);
      await expect(row(form, MEMBER)).toContainText("Available");
      await expect(row(form, MEMBER)).not.toContainText("needs their approval");
      await enrollMember(page, form);
      await expect(page.getByText(`Enrolled: ${MEMBER}`)).toBeVisible();

      await openBell(member, `${LEADER} enrolled you in ${SESSION}`);
      await expect(member).toHaveURL(new RegExp(EVENT_URL));

      // A seated member's place is theirs to give back, not the leader's.
      const seated = await enrollmentForm(page);
      await expect(row(seated, MEMBER)).toContainText("Already enrolled");
      await expect(row(seated, MEMBER)).toContainText("They manage their own enrollment");
      await leaveAsMember(member);
    });

    await test.step("a member who asks first gets a held seat to claim", async () => {
      await member.goto(party.url);
      await member.getByRole("button", { name: "Ask me before each signup" }).click();
      await expect(member.getByRole("button", { name: "Allow direct signup" })).toBeVisible();

      const form = await enrollmentForm(page);
      await expect(row(form, MEMBER)).toContainText("needs their approval");
      await enrollMember(page, form);
      await expect(page.getByText(`Seat held (awaiting their approval): ${MEMBER}`)).toBeVisible();

      const held = await enrollmentForm(page);
      await expect(row(held, MEMBER)).toContainText("Seat held — awaiting their approval");

      await openBell(member, `${LEADER} saved you a seat in ${SESSION}`);
      await expect(member.getByRole("heading", { name: "Claim your spot" })).toBeVisible();
      await member.getByRole("button", { name: "Claim my spot" }).click();
      await expect(member).toHaveURL(new RegExp(EVENT_URL));

      const claimed = await enrollmentForm(page);
      await expect(row(claimed, MEMBER)).toContainText("Already enrolled");
      await attachArtifacts(testInfo, {
        name: "party-leader-enrollment",
        region: claimed,
        facts: { session: SESSION, leader: LEADER, member: MEMBER, claimed: true },
      });
      await leaveAsMember(member);
    });

    await member.context().close();
  });
});
