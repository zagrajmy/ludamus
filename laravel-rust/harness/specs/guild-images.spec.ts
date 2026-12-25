import { managerState } from "../../../tests/e2e/tests/helpers/auth";
import { expect, test } from "../../../tests/e2e/tests/helpers/fixtures";

test.use({ storageState: managerState });

test("the guild list waits to fetch distant logos until the manager scrolls", async ({ page }) => {
  // Supply a long list on the Cancel link's Inertia visit without changing any real guilds.
  await page.goto("/multiverse/panel/guilds/create/");
  await page.route("**/multiverse/panel/guilds/", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.props.guilds = Array.from({ length: 200 }, (_, id) => ({
      id,
      name: `Guild ${id}`,
      logo: `test-guild-${id}.svg`,
      memberCount: 0,
    }));
    await route.fulfill({ response, json: data });
  });
  const requested = new Set<string>();
  await page.route("**/media/test-guild-*.svg", async (route) => {
    requested.add(new URL(route.request().url()).pathname);
    await route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>',
    });
  });

  await page.getByRole("link", { name: "Cancel" }).click();
  const last = page.getByRole("row").filter({ hasText: "Guild 199" });
  await expect(last).toBeAttached();
  await expect.poll(() => requested.has("/media/test-guild-0.svg")).toBe(true);
  expect(requested.has("/media/test-guild-199.svg")).toBe(false);

  await last.scrollIntoViewIfNeeded();
  await expect.poll(() => requested.has("/media/test-guild-199.svg")).toBe(true);
});
