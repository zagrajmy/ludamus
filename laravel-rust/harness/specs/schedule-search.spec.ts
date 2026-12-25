import { expect, test } from "../../../tests/e2e/tests/helpers/fixtures";
import { DENSE_EVENT_URL } from "../../../tests/e2e/tests/helpers/urls";

test("an empty search keeps the reader's folded days when results return", async ({ page }) => {
  await page.goto(DENSE_EVENT_URL);
  const day = page.getByRole("heading", { level: 3 }).getByRole("button").first();
  await expect(day).toHaveAttribute("aria-expanded", "true");
  await day.press("Enter");
  await expect(day).toHaveAttribute("aria-expanded", "false");

  const search = page.getByRole("textbox", { name: "Search by name or text..." });
  await search.fill("zzzznomatch");
  await expect(page.getByText("No sessions match your filters")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Jump to time" })).toBeHidden();
  await expect(page.getByRole("article")).toHaveCount(0);

  await search.clear();
  await expect(search).toBeFocused();
  await expect(day).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("article").first()).toBeVisible();
});

test("an empty schedule link can switch views before the search is cleared", async ({ page }) => {
  await page.goto(`${DENSE_EVENT_URL}?q=zzzznomatch`);
  const empty = page.getByText("No sessions match your filters");
  await expect(empty).toBeVisible();
  const rooms = page.getByRole("region", { name: "Rooms schedule" });
  await page.getByRole("tab", { name: "Rooms" }).click();
  await expect(rooms).toBeHidden();
  await page.getByRole("button", { name: "Clear all filters" }).click();
  await expect(empty).toBeHidden();
  await expect(rooms).toBeVisible({ timeout: 30_000 });

  await page.getByRole("tab", { name: "List" }).click();
  await expect(rooms).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole("article").first()).toBeVisible();
});
