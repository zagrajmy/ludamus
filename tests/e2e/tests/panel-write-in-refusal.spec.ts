import { type Page } from "bloodwright-core/test";

import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: chip-lab's category asks "Table needs" (bootstrap_data.py), which takes
// several answers and a written-in one. The browser caps the write-in at the
// field's length, so the request is rewritten on its way out to carry one the
// server refuses.
const QUESTION = "What do you need at the table?";

// Every write-in in the request gets a value too long for it; chips keep the
// submitted one in an input of their own, so it is found by its name's suffix.
const tooLong = async (page: Page) => {
  await page.route(
    (url) => url.pathname.endsWith("/edit/"),
    async (route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      const body = route.request().postData() ?? "";
      const long = "a".repeat(300);
      const multipart = /(name="[^"]*_custom"\r\n\r\n)[^\r\n]*/g;
      const encoded = /(^|&)([^=&]*_custom=)[^&]*/g;
      await route.continue({
        postData: body.includes("\r\n")
          ? body.replace(multipart, `$1${long}`)
          : body.replace(encoded, `$1$2${long}`),
      });
    },
  );
};

test.describe("Panel proposal form: a refused write-in", () => {
  test.use({ storageState: managerState });

  test("shows the refusal beside the write-in it is about", async ({ page }) => {
    await page.goto("/panel/event/chip-lab/proposals/?status=all");
    await page.getByRole("table").getByRole("link", { name: "Lantern Dice Trial" }).click();
    await expect(page.getByRole("heading", { name: "Lantern Dice Trial" })).toBeVisible();
    await page.goto(`${new URL(page.url()).pathname}edit/`);

    const custom = page.getByLabel(`Custom value for: ${QUESTION}`);
    await expect(custom).toBeVisible();
    await tooLong(page);

    await custom.fill("spare pencils");
    await page.getByRole("button", { name: "Save", exact: true }).click();

    const refused = page.getByLabel(`Custom value for: ${QUESTION}`);
    await expect(refused).toHaveAttribute("aria-invalid", "true");
    await expect(refused).toHaveAccessibleDescription(/Ensure this value has at most/);
  });
});
