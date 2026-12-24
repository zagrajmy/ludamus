import { expect, test } from "./helpers/fixtures";

// NOTE: the board holds twelve closed listings "Archived table NN"
// (bootstrap_data.py), more than the smallest page of ten.
test.describe("Board pagination", () => {
  test("says where the page is and keeps the filters and the page size", async ({ page }) => {
    await page.goto("/board/?closed=on");
    await expect(page.getByText(/Page 1 of \d+/)).toBeVisible();

    await page.getByLabel("Per page:").selectOption({ label: "10" });
    await expect(page).toHaveURL(/page_size=10/);
    await expect(page).toHaveURL(/closed=on/);
    await expect(page.getByText(/Page 1 of \d+/)).toBeVisible();
    await expect(page.getByLabel("Per page:")).toHaveValue(/page_size=10/);
    await expect(page.getByRole("link", { name: "Previous" })).toHaveCount(0);

    await page.getByRole("link", { name: "Next", exact: true }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(page).toHaveURL(/page_size=10/);
    await expect(page).toHaveURL(/closed=on/);
    await expect(page.getByText(/Page 2 of \d+/)).toBeVisible();
    await expect(
      page.getByRole("search", { name: "Filter listings" }).getByLabel("Show closed"),
    ).toBeChecked();

    await page.getByRole("link", { name: "Previous", exact: true }).click();
    await expect(page.getByText(/Page 1 of \d+/)).toBeVisible();
    await expect(page).toHaveURL(/closed=on/);
  });

  test("a filter change keeps the page size", async ({ page }) => {
    await page.goto("/board/?closed=on&page_size=10");
    const filters = page.getByRole("search", { name: "Filter listings" });

    await filters.getByLabel("Search").fill("Archived table");

    await expect(page).toHaveURL(/q=Archived/);
    await expect(page).toHaveURL(/page_size=10/);
    await expect(page.getByText("Page 1 of 2")).toBeVisible();
  });
});
