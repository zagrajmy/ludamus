import { expect, test } from "./helpers/fixtures";
import { EMPTY_SPHERE } from "./helpers/urls";

const DESCRIPTION_TAGS = [
  'meta[name="description"]',
  'meta[property="og:description"]',
  'meta[name="twitter:description"]',
];

test.describe("Meta description", () => {
  test("the landing page pitches the product", async ({ page }) => {
    await page.goto("/");

    for (const tag of DESCRIPTION_TAGS) {
      const content = await page.locator(tag).getAttribute("content");
      // Django's template wraps the text in its block's indentation.
      expect(content?.trim()).toBe(
        "Zagrajmy runs your event programme: proposals, review, the schedule, the event page, enrollment with waiting lists, and print. Write to us: kontakt@zagrajmy.net",
      );
    }
  });

  test("a sphere's feed names the sphere", async ({ page }) => {
    // NOTE: the seed names this sphere "Empty Sphere Sphere".
    await page.goto(`${EMPTY_SPHERE}/`);

    for (const tag of DESCRIPTION_TAGS) {
      await expect(page.locator(tag)).toHaveAttribute(
        "content",
        "Programme and sign-ups for Empty Sphere Sphere.",
      );
    }
  });
});
