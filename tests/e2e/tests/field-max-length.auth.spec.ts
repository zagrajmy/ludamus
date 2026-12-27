import { type Page } from "bloodwright-core/test";

import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

const FIELD_PAGES = ["session-fields", "personal-data"];

const saveMaxLength = async (page: Page, length: string, button: string) => {
  await page.getByLabel("Max Length").fill(length);
  await page.getByRole("button", { name: button }).click();
};

test.describe("Field length limit", () => {
  test.use({ storageState: managerState });

  for (const path of FIELD_PAGES) {
    test(`says why a too large limit is refused: ${path}`, async ({ page }, testInfo) => {
      const name = `Length Limit ${testInfo.project.name} ${testInfo.retry}`;
      const refusal = page.getByText("Enter a smaller number.");

      await page.goto(`/panel/event/frostfire-con/cfp/${path}/create/`);
      await page.getByLabel(/^Name/).fill(name);
      await page.getByLabel(/^Question/).fill("How long?");
      await saveMaxLength(page, "2147483648", "Create");
      await expect(refusal).toBeVisible();

      await saveMaxLength(page, "80", "Create");
      const row = page.getByRole("row", { name });
      await row.getByRole("link", { name: "Edit" }).click();
      await saveMaxLength(page, "2147483648", "Save");
      await expect(refusal).toBeVisible();
    });
  }
});
