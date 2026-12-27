import { type Page } from "bloodwright-core/test";
import path from "node:path";

import { expect, test } from "./helpers/fixtures";

// NOTE: Corin Abacus manages one companion, Pim Abacus (bootstrap_data.py), and
// nobody else signs up on tally-night. One Stool Story has one seat; Long Bench
// Story has six, and the event takes guests without an account. No test saves.
test.use({ storageState: path.join(__dirname, "..", ".auth-state-e2e-tally-host.json") });

const GUESTS = "Guests without an account";

const enrollPage = async (page: Page, title: string) => {
  await page.goto("/event/tally-night/");
  // NOTE: the card's description sits above its stretched link, so a pointer
  // click lands on the text; the keyboard reaches the link itself.
  await page.getByRole("link", { name: `Open details for ${title}` }).press("Enter");
  await page
    .getByRole("dialog", { name: title })
    .getByRole("link", { name: "with others" })
    .click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
};

// NOTE: the tally is icons and numbers, hidden from assistive technology (the
// rows carry the words), so no role or name reaches it.
const tally = (page: Page) => ({
  all: page.locator("[data-enroll-tally]"),
  seats: page.locator("[data-enroll-tally-seats]"),
  waiting: page.locator("[data-enroll-tally-wait]"),
});

test.describe("Enroll page tally", () => {
  test("counts who gets a seat and who waits as people are ticked", async ({ page }) => {
    await enrollPage(page, "One Stool Story");
    const { all, seats, waiting } = tally(page);
    await expect(all).toBeVisible();
    await expect(seats).toHaveText("1");
    await expect(waiting).toHaveText("0");

    await page.getByRole("checkbox", { name: "Include Pim Abacus" }).check();
    await expect(seats).toHaveText("1");
    await expect(waiting).toHaveText("1");

    await page.getByRole("checkbox", { name: "Include You · Corin Abacus" }).uncheck();
    await expect(seats).toHaveText("1");
    await expect(waiting).toHaveText("0");

    await page.getByRole("checkbox", { name: "Include Pim Abacus" }).uncheck();
    await expect(all).toBeHidden();
  });

  test("counts added guests as seats", async ({ page }) => {
    await enrollPage(page, "Long Bench Story");
    const { seats, waiting } = tally(page);
    await expect(seats).toHaveText("1");

    await page.getByRole("button", { name: `Increase: ${GUESTS}` }).click();
    await page.getByRole("button", { name: `Increase: ${GUESTS}` }).click();

    await expect(seats).toHaveText("3");
    await expect(waiting).toHaveText("0");
  });
});
