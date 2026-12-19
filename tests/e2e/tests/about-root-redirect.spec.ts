import { expect, test } from "./helpers/fixtures";
import { BASE_URL, EMPTY_SPHERE } from "./helpers/urls";

test("a convention's about page moves to the root domain's copy for good", async ({ page }) => {
  const response = await page.goto(`${EMPTY_SPHERE}/about/`);

  await expect(page).toHaveURL(new URL("/about/", BASE_URL).href);
  const first = await response?.request().redirectedFrom()?.response();
  expect(first?.status()).toBe(301);
});
