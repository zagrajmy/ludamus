import { expect, test } from "../../../tests/e2e/tests/helpers/fixtures";
import { DENSE_EVENT_URL } from "../../../tests/e2e/tests/helpers/urls";

test("a room tile returns to its original size after filtering and resizing", async ({ page }) => {
  await page.goto(`${DENSE_EVENT_URL}?view=rooms`);
  const search = page.getByRole("textbox", { name: "Search by name or text..." });
  const rooms = page.getByRole("region", { name: "Rooms schedule" });
  const first = rooms.getByRole("link", { name: "Open details for Half-hour handover 1" });
  const second = rooms.getByRole("link", { name: "Open details for Half-hour handover 2" });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await second.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const size = () => second.evaluate((link) => [link.clientWidth, link.clientHeight]);
  const original = await size();
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("A fixed viewport is needed to restore the room width");

  await search.fill("handover");
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  const filtered = await size();
  await search.fill("handover 2");
  await expect(first).toHaveCount(0);
  await expect(second).toBeVisible();
  await expect.poll(size).toEqual(filtered);
  await page.setViewportSize({ width: viewport.width > 600 ? 390 : 1280, height: viewport.height });
  await search.clear();
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await page.setViewportSize(viewport);
  await second.scrollIntoViewIfNeeded();
  await expect.poll(size).toEqual(original);
});
