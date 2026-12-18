import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// An organizer using a screen reader hears which fields cannot be left empty
// ("(required)" in the name, not only a red star), and a page with no header
// of its own does not open on an empty paragraph.

test.use({ storageState: managerState });

test.describe("Required marks and header band", () => {
  test("the proposal form's facilitators section is announced as required", async ({ page }) => {
    await page.goto("/panel/event/frostfire-con/proposals/create/");

    await expect(
      page.getByRole("heading", { name: "Facilitators (required)", exact: true }),
    ).toBeVisible();
  });

  test("the event settings name field is announced as required", async ({ page }) => {
    await page.goto("/panel/event/lakeside-weekend/settings/");

    await expect(
      page.getByRole("textbox", { name: "Event Name (required)", exact: true }),
    ).toBeVisible();
  });

  test("the announcement title field is announced as required", async ({ page }) => {
    await page.goto("/multiverse/panel/announcements/create/");

    await expect(
      page.getByRole("textbox", { name: "Title (required)", exact: true }),
    ).toBeVisible();
  });

  test("the dashboard's main region opens on its own heading, not an empty paragraph", async ({
    page,
  }) => {
    await page.goto("/dashboard/");

    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: "Your dashboard" })).toBeVisible();
    await expect(main.getByRole("paragraph").filter({ hasText: /^\s*$/ })).toHaveCount(0);
    const first = await main.evaluate((el) => el.firstElementChild?.tagName ?? "");
    expect(first).not.toBe("P");
  });
});
