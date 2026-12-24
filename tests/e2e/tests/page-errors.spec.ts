import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// Pages whose words are chosen outside the shared page frame. A page that starts in the wrong
// language swaps its text once the scripts run and reports an error on the way.
const PAGES = [
  { url: "/event/retro-mini-jam/maps/", heading: "Maps" },
  { url: "/crowd/profile/parties/", heading: undefined },
  { url: "/brand/", heading: "Logo & Brand Guidelines" },
];

test.describe("Page errors", () => {
  test.use({ storageState: managerState });

  for (const { url, heading } of PAGES) {
    test(`${url} opens in English without a script error`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));

      const response = await page.goto(url);
      expect(response?.ok()).toBe(true);
      const title = page.getByRole("heading", { level: 1 });
      await expect(title).toBeVisible();
      if (heading !== undefined) await expect(title).toHaveText(heading);
      // Scripts are deferred, so an answering menu shows that they have run.
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Command menu" })).toBeVisible();

      expect(errors).toEqual([]);
    });
  }
});
