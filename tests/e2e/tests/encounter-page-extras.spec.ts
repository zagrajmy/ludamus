import { expect, test } from "./helpers/fixtures";

// NOTE: the seed starts ENCQR1 two days and eight hours from now, and ENCGO1
// an hour ago, so one is ahead and one has begun.
test.describe("Encounter page, signed out", () => {
  test("offers to copy the details beside the calendar", async ({ page }) => {
    await page.goto("/e/ENCQR1/");

    await expect(
      page.getByRole("button", { name: "Copy details" }).filter({ visible: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Add to calendar" }).filter({ visible: true }).first(),
    ).toBeVisible();
  });

  test("counts down to the start", async ({ page }) => {
    await page.goto("/e/ENCQR1/");

    await expect(page.getByRole("main")).toContainText(
      /Time until encounter\s*02\s*d\s*\d\d\s*h\s*\d\d\s*m\s*\d\d\s*s/,
    );
  });

  test("says the encounter has started once it has", async ({ page }) => {
    await page.goto("/e/ENCGO1/");

    await expect(page.getByText("Time until encounter")).toBeVisible();
    await expect(page.getByText("The encounter has started!")).toBeVisible();
  });

  test("unfurls with its time, place and description", async ({ page, baseURL }) => {
    await page.goto("/e/ENCQR1/");

    for (const tag of [
      'meta[name="description"]',
      'meta[property="og:description"]',
      'meta[name="twitter:description"]',
    ]) {
      await expect(page.locator(tag)).toHaveAttribute(
        "content",
        /— Tester's place \| Casual evening of light wargames and snacks\.$/,
      );
    }
    const image = await page.locator('meta[property="og:image"]').getAttribute("content");
    // Django's template wraps the address in its block's indentation.
    expect(image?.trim()).toBe(new URL("/static/og-image.jpg", baseURL).toString());
  });
});
