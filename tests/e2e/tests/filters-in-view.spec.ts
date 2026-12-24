import { expect, test } from "./helpers/fixtures";
import { DENSE_EVENT_URL } from "./helpers/urls";

test.describe("Filters opened from the bottom of the screen", () => {
  test("shows the filters where there was no room below the button", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(DENSE_EVENT_URL);
    const trigger = page.getByRole("button", { exact: true, name: "Filters" });
    await trigger.evaluate((button) => button.scrollIntoView({ block: "end" }));
    await trigger.click();

    await expect(page.getByRole("combobox", { name: "Status" })).toBeInViewport({ ratio: 1 });
    await expect(trigger).toBeInViewport({ ratio: 1 });
  });

  test("leaves the page where it is when the filters already fit", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1700 });
    await page.goto(DENSE_EVENT_URL);
    const trigger = page.getByRole("button", { exact: true, name: "Filters" });
    const before = await trigger.boundingBox();
    await trigger.click();

    await expect(page.getByRole("combobox", { name: "Status" })).toBeInViewport({ ratio: 1 });
    expect((await trigger.boundingBox())?.y).toBe(before?.y);
  });
});
