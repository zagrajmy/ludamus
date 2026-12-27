import { type Page } from "bloodwright-core/test";

import { expect, test } from "./helpers/fixtures";

// NOTE: hearth-night has an open enrollment window; past-convention is over
// and has none (bootstrap_data.py). A visitor who is not signed in is offered
// the way in only where signing in would let them take a seat.

const openSession = async (page: Page, eventUrl: string, title: string) => {
  await page.goto(eventUrl);
  // NOTE: the card's description sits above its stretched link, so a pointer
  // click lands on the text; the keyboard reaches the link itself.
  await page.getByRole("link", { name: `Open details for ${title}` }).press("Enter");
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  return dialog;
};

test.describe("The session dialog for a visitor who is not signed in", () => {
  test("offers the sign-in way to enroll while enrollment is open", async ({ page }) => {
    const dialog = await openSession(page, "/event/hearth-night/", "Two Chair Tale");

    const login = dialog.getByRole("link", { name: "Login to Enroll" });
    await expect(login).toBeVisible();
    await expect(login).toHaveAttribute("href", /\/crowd\/auth0\/do\/login\?next=/);
  });

  test("offers no way to enroll in a session of a convention that is over", async ({ page }) => {
    const dialog = await openSession(page, "/event/past-convention/", "Finished Session Demo");

    // The dialog has loaded its seats: the roster trigger shows them.
    await expect(dialog.getByRole("button", { name: "Participants" })).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Login to Enroll" })).toHaveCount(0);
    await expect(dialog.getByRole("link", { name: "Enroll Anonymously" })).toHaveCount(0);
  });
});
