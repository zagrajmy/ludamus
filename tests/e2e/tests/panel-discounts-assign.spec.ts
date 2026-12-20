import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: frostfire-con is the panel-lab event: bootstrap_facilitators.py seeds it
// with facilitators who hold no discount. Nothing here is saved.
const DISCOUNTS_URL = "/panel/event/frostfire-con/discounts/";

test.describe("Panel discounts: the assign dialog", () => {
  test.use({ storageState: managerState });

  test("the assign address of a facilitator opens their dialog", async ({ page }) => {
    await page.goto(DISCOUNTS_URL);
    const href = await page.getByRole("link", { name: "Assign" }).first().getAttribute("href");
    const facilitator = /assign=(\d+)/.exec(href ?? "")?.[1];
    expect(facilitator).toBeDefined();

    await page.goto(`${DISCOUNTS_URL}${facilitator}/assign/`);

    await expect(page).toHaveURL(new RegExp(`\\?assign=${facilitator}$`));
    await expect(page.getByRole("dialog", { name: "Assign discount" })).toBeVisible();
  });

  test("a value the server refuses stays in the dialog with the reason", async ({ page }) => {
    await page.goto(DISCOUNTS_URL);
    await page.getByRole("link", { name: "Assign" }).first().click();
    const modal = page.getByRole("dialog", { name: "Assign discount" });

    await modal.getByLabel("Value").fill("123456789.01");
    await modal.getByRole("button", { name: "Assign discount" }).click();

    await expect(modal).toBeVisible();
    await expect(modal.getByText(/Ensure that there are no more than/)).toBeVisible();
  });
});
