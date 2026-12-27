import { superuserState } from "../../../tests/e2e/tests/helpers/auth";
import { expect, test } from "../../../tests/e2e/tests/helpers/fixtures";
import { DENSE_EVENT_URL } from "../../../tests/e2e/tests/helpers/urls";

test.use({ storageState: superuserState });

test("Bookmarked picks up earlier clicks and restores a session after a dropped request", async ({
  page,
}) => {
  await page.goto(DENSE_EVENT_URL);
  // Use a distinctive server count to follow the same session through the filter.
  await page.route(/\/bookmark\/$/, (route) =>
    route.fulfill({ json: { bookmarked: true, count: 1234 } }),
  );
  const unmarked = page.getByRole("button", { name: /Bookmark session/, pressed: false });
  const marked = page.getByRole("button", { name: /Bookmark session 1234/, pressed: true }).first();
  await unmarked.first().click();
  await expect(marked).toBeVisible();
  await page.getByRole("button", { exact: true, name: "Filters" }).click();
  await page.getByLabel("Status", { exact: true }).selectOption("my-bookmarked");
  await expect(unmarked).toHaveCount(0);
  await expect(marked).toBeVisible();

  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/bookmark\/$/, async (route) => {
    await held;
    await route.abort("connectionreset");
  });
  await marked.click();
  await expect(marked).toBeHidden();
  await expect(unmarked).toHaveCount(0);
  release();
  await expect(marked).toBeVisible();
});
