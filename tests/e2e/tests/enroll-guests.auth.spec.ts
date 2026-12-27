import { type Page } from "bloodwright-core/test";
import path from "node:path";

import { attachArtifacts } from "./helpers/artifacts";
import { expect, test } from "./helpers/fixtures";

// NOTE: lantern-fair takes people without an account (bootstrap_data.py), so
// its enroll page offers the guests stepper. Lantern Walk has room; Cellar
// Duel's one seat belongs to a seeded member. Maren Hearth brings the guests
// here and leaves her own box unticked, so other specs on these sessions keep
// their seats: the run holds at most one.
test.use({ storageState: path.join(__dirname, "..", ".auth-state-e2e-hearth-host.json") });

const EVENT_URL = "/event/lantern-fair/";
const HOST = "Maren Hearth";
const GUESTS = "Guests without an account";

const openSession = async (page: Page, title: string) => {
  await page.goto(EVENT_URL);
  // NOTE: the card's description sits above its stretched link, so a pointer
  // click lands on the text; the keyboard reaches the link itself.
  await page.getByRole("link", { name: `Open details for ${title}` }).press("Enter");
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  return dialog;
};

const enrollmentForm = async (page: Page, title: string) => {
  const dialog = await openSession(page, title);
  await dialog.getByRole("link", { name: "with others" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  // The page offers the member's own seat first; this spec moves guests only.
  await page.getByRole("checkbox", { name: `Include You · ${HOST}` }).uncheck();
  return page.getByRole("spinbutton", { name: GUESTS });
};

const flash = (page: Page, text: string) =>
  page.getByRole("region", { name: "Notifications" }).getByText(text);

const guestsOnRoster = async (page: Page, title: string) => {
  const dialog = await openSession(page, title);
  await dialog.getByRole("button", { name: "Participants" }).click();
  const roster = dialog.getByRole("dialog", { name: "Participants" });
  await expect(roster).toBeVisible();
  return roster.getByText(`${HOST} +1`, { exact: true });
};

// Setting the count to zero gives every guest seat back. The tests start with
// it, so a retry after a failed run starts from the seed.
const bringNobody = async (page: Page, title: string) => {
  const guests = await enrollmentForm(page, title);
  if ((await guests.inputValue()) === "0") return;
  await guests.fill("0");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page).toHaveURL(new RegExp(`${EVENT_URL}$`));
};

test.describe.configure({ mode: "serial" });

test.describe("Bringing guests without an account", () => {
  test("a guest takes a seat under the member's name, and the member gives it back", async ({
    page,
  }, testInfo) => {
    await bringNobody(page, "Lantern Walk");

    const guests = await enrollmentForm(page, "Lantern Walk");
    await expect(guests).toHaveValue("0");
    await page.getByRole("button", { name: `Increase: ${GUESTS}` }).click();
    await expect(guests).toHaveValue("1");
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(page).toHaveURL(new RegExp(`${EVENT_URL}$`));
    await expect(flash(page, "Guests you bring: 1")).toBeVisible();

    await expect(await guestsOnRoster(page, "Lantern Walk")).toHaveCount(1);
    await attachArtifacts(testInfo, {
      name: "enroll-guests-seated",
      region: page.getByRole("dialog", { name: "Lantern Walk" }),
      facts: { session: "Lantern Walk", host: HOST, guests: 1 },
    });

    const kept = await enrollmentForm(page, "Lantern Walk");
    await expect(kept).toHaveValue("1");
    await page.getByRole("button", { name: `Decrease: ${GUESTS}` }).click();
    await expect(kept).toHaveValue("0");
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(page).toHaveURL(new RegExp(`${EVENT_URL}$`));
    await expect(flash(page, "Guests you bring: 0")).toBeVisible();

    await expect(await guestsOnRoster(page, "Lantern Walk")).toHaveCount(0);
  });

  test("a full session refuses the guest instead of putting them on the waiting list", async ({
    page,
  }) => {
    const guests = await enrollmentForm(page, "Cellar Duel");
    await expect(guests).toHaveValue("0");
    await page.getByRole("button", { name: `Increase: ${GUESTS}` }).click();
    await page.getByRole("button", { name: "Confirm" }).click();

    await expect(
      flash(
        page,
        "Not enough spots available. 1 spots requested, 0 available. Bring fewer guests or use the waiting list for account holders.",
      ),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Cellar Duel", level: 1 })).toBeVisible();
    await expect(page.getByRole("spinbutton", { name: GUESTS })).toHaveValue("0");
    await expect(await guestsOnRoster(page, "Cellar Duel")).toHaveCount(0);
  });
});
