import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: roster-lab (bootstrap_data.py) has twelve pending proposals, "Amber
// Road" the newest and "Lantern Moth" the oldest. Its saved columns are Game
// system, Title, Presenter name, Status, Created: a session field first and
// no Category.
const LIST_URL = "/panel/event/roster-lab/proposals/";

test.describe("Panel proposals list", () => {
  test.use({ storageState: managerState });

  test("shows the columns the organizer chose and links the first one", async ({ page }) => {
    await page.goto(LIST_URL);
    const table = page.getByRole("table");

    await expect(table.getByRole("columnheader", { name: "Game system" })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Title" })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Category" })).toHaveCount(0);
    const amber = table.getByRole("row").filter({ hasText: "Amber Road" });
    const link = amber.getByRole("link", { name: "Amber Road" });
    await expect(link).toHaveText("Mothership");
    await expect(amber).toContainText("Mona Vale");

    await link.click();
    await expect(page).toHaveURL(/\/proposals\/\d+\/\?next=/);
    await expect(page.getByRole("heading", { name: "Amber Road" })).toBeVisible();
  });

  test("sorts by a column, says so on its header and keeps the sort while filtering", async ({
    page,
  }) => {
    await page.goto(LIST_URL);
    const table = page.getByRole("table");
    const title = table.getByRole("columnheader", { name: "Title" });
    const firstRow = table.getByRole("row").nth(1);

    // Unsorted, the newest proposal leads.
    await expect(title).toHaveAttribute("aria-sort", "none");
    await expect(firstRow).toContainText("Amber Road");

    await title.getByRole("link").click();
    await expect(title).toHaveAttribute("aria-sort", "ascending");
    await expect(firstRow).toContainText("Amber Road");

    await title.getByRole("link").click();
    await expect(title).toHaveAttribute("aria-sort", "descending");
    await expect(firstRow).toContainText("Lantern Moth");

    const search = page.getByRole("textbox", { name: "Search" });
    await search.fill("Lantern");
    await search.press("Enter");
    await expect(table.getByRole("row")).toHaveCount(4);
    await expect(firstRow).toContainText("Lantern Moth");
    await expect(page).toHaveURL(/sort=-title/);
    await expect(title).toHaveAttribute("aria-sort", "descending");
  });

  test("pages through the proposals and keeps the filters", async ({ page }) => {
    await page.goto(`${LIST_URL}?status=pending&sort=title&page_size=10`);
    const table = page.getByRole("table");

    await expect(page.getByText("Page 1 of 2")).toBeVisible();
    await expect(table.getByRole("row")).toHaveCount(11);
    await expect(table.getByRole("row").nth(1)).toContainText("Amber Road");

    await page.getByRole("link", { name: "Next", exact: true }).click();

    await expect(page.getByText("Page 2 of 2")).toBeVisible();
    await expect(table.getByRole("row")).toHaveCount(3);
    await expect(table.getByRole("row").nth(2)).toContainText("Lantern Moth");
    await expect(page).toHaveURL(/status=pending/);
    await expect(page).toHaveURL(/sort=title/);
  });
});
