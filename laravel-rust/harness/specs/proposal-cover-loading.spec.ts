import { managerState } from "../../../tests/e2e/tests/helpers/auth";
import { expect, test } from "../../../tests/e2e/tests/helpers/fixtures";

test.use({ storageState: managerState });

test("the proposal queue fetches distant covers when scrolled into view", async ({ page }) => {
  await page.goto("/event/autumn-open/");
  await page.getByRole("link", { name: "Review proposal Pending Neon Proposal" }).press("Enter");
  const back = page.getByRole("link", { name: "Back to event" });
  await expect(back).toBeVisible();

  // The return visit carries a full queue without creating or editing any proposals.
  await page.route("**/event/autumn-open/", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const queue = data.props.reviewQueue;
    queue.cards = Array.from({ length: 100 }, (_, id) => ({
      ...queue.cards[0],
      id,
      title: `Entry ${id}`,
      coverUrl: `/media/test-proposal-${id}.svg`,
    }));
    await route.fulfill({ response, json: data });
  });
  const requested = new Set<string>();
  await page.route("**/media/test-proposal-*.svg", async (route) => {
    requested.add(new URL(route.request().url()).pathname);
    await route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"/>',
    });
  });

  await back.click();
  const last = page.getByRole("heading", { name: "Entry 99" });
  await expect(last).toBeAttached();
  await expect.poll(() => requested.has("/media/test-proposal-0.svg")).toBe(true);
  expect(requested.has("/media/test-proposal-99.svg")).toBe(false);

  await last.scrollIntoViewIfNeeded();
  await expect.poll(() => requested.has("/media/test-proposal-99.svg")).toBe(true);
});
