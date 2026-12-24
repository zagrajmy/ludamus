import { expect, test } from "./helpers/fixtures";

// A chat autolinker that swallows the sentence's closing paren and dot, or an
// emoji, into a pasted event link should not strand the reader on a 404.
test.describe("Event links with trailing junk", () => {
  test("a paren and a dot lead on to the event", async ({ page }) => {
    await page.goto("/event/autumn-open/).");

    await expect(page).toHaveURL(/\/event\/autumn-open\/$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Autumn Open Playtest" }),
    ).toBeVisible();
  });

  test("an emoji leads on to the event for good", async ({ request }) => {
    const response = await request.get("/event/autumn-open/%F0%9F%8E%B2", { maxRedirects: 0 });

    expect(response.status()).toBe(301);
    expect(response.headers().location).toMatch(/\/event\/autumn-open\/$/);
  });

  test("a junk link to a missing event lands on the feed with a word why", async ({ page }) => {
    await page.goto("/event/no-such-event/).");

    await expect(page).toHaveURL(/localhost:8000\/$/);
    await expect(page.getByText("That event isn't available.")).toBeVisible();
  });
});
