import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: roster-lab (bootstrap_data.py) has twelve facilitators, Ada Quill to
// Lux Tarn, eleven more in the bin, and three personal-data fields. Its saved
// columns are Shirt size, Display Name, First time, Dietary notes, Sessions,
// Organizer, so the first column is a personal-data one.
const LIST_URL = "/panel/event/roster-lab/facilitators/";
const ADA_NOTES = "No peanuts please, and nothing with sesame in it";

test.describe("Panel facilitators list", () => {
  test.use({ storageState: managerState });

  test("shows the personal-data columns and links the first one to the facilitator", async ({
    page,
  }) => {
    await page.goto(LIST_URL);

    const table = page.getByRole("table");
    await expect(table.getByRole("columnheader", { name: "Shirt size" })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "First time" })).toBeVisible();
    const ada = table.getByRole("row").filter({ hasText: "Ada Quill" });
    const link = ada.getByRole("link", { name: "Ada Quill" });
    await expect(link).toHaveText("M");
    await expect(ada.getByRole("cell", { name: "Yes", exact: true })).toBeVisible();
    const basil = table.getByRole("row").filter({ hasText: "Basil Thorn" });
    await expect(basil.getByRole("cell", { name: "No", exact: true })).toBeVisible();

    // A long answer is cut in the cell and whole in its tooltip.
    const notes = ada.getByTitle(ADA_NOTES);
    await expect(notes).toHaveText("No peanuts please, and nothing with ses…");

    await link.click();
    await expect(page).toHaveURL(/\/facilitators\/ada-quill\/$/);
  });

  test("sorts by a column and says so on its header", async ({ page }) => {
    await page.goto(LIST_URL);
    const table = page.getByRole("table");
    const name = table.getByRole("columnheader", { name: "Display Name" });
    const firstRow = table.getByRole("row").nth(1);

    await expect(name).toHaveAttribute("aria-sort", "ascending");
    await expect(firstRow).toContainText("Ada Quill");

    await name.getByRole("link").click();
    await expect(name).toHaveAttribute("aria-sort", "descending");
    await expect(firstRow).toContainText("Lux Tarn");
    await expect(page).toHaveURL(/sort=-name/);

    const shirt = table.getByRole("columnheader", { name: "Shirt size" });
    await expect(shirt).toHaveAttribute("aria-sort", "none");
    await shirt.getByRole("link").click();
    await expect(shirt).toHaveAttribute("aria-sort", "ascending");
    await expect(name).toHaveAttribute("aria-sort", "none");
  });

  test("pages through the roster and keeps the sort", async ({ page }) => {
    await page.goto(`${LIST_URL}?sort=-name&page_size=10`);
    const table = page.getByRole("table");

    await expect(page.getByText("Page 1 of 2")).toBeVisible();
    await expect(table.getByRole("row")).toHaveCount(11);
    await expect(table.getByRole("row").nth(1)).toContainText("Lux Tarn");

    await page.getByRole("link", { name: "Next", exact: true }).click();

    await expect(page.getByText("Page 2 of 2")).toBeVisible();
    await expect(table.getByRole("row")).toHaveCount(3);
    await expect(table.getByRole("row").nth(2)).toContainText("Ada Quill");
    await expect(page).toHaveURL(/sort=-name/);
    await expect(page.getByRole("link", { name: "Previous", exact: true })).toBeVisible();
  });

  test("filters by a checkbox field and by a select field", async ({ page }) => {
    await page.goto(LIST_URL);
    const table = page.getByRole("table");

    await page.getByRole("checkbox", { name: "First time" }).check();
    await expect(table.getByRole("row")).toHaveCount(5);
    await expect(table).toContainText("Ada Quill");
    await expect(table).not.toContainText("Basil Thorn");

    await page.getByRole("combobox", { name: "Shirt size" }).selectOption("L");
    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(table).toContainText("Ines Calder");
  });

  test("searches the answers to text fields", async ({ page }) => {
    await page.goto(LIST_URL);
    const table = page.getByRole("table");

    const search = page.getByRole("textbox", { name: "Search" });
    await search.fill("peanuts");
    await search.press("Enter");

    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(table).toContainText("Ada Quill");
  });

  test("an organizer takes a facilitator on and steps down again", async ({ page }) => {
    await page.goto(LIST_URL);
    const row = page.getByRole("table").getByRole("row").filter({ hasText: "Lux Tarn" });

    await row.getByRole("button", { name: "Become the organizer of Lux Tarn" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Take Lux Tarn on? You handle them until you step down.");
    await confirm.getByRole("button", { name: "Assign to me" }).click();
    await expect(row).toContainText("E2E Manager");
    // NOTE: the confirmation is attached by a script; a click before the page
    // has loaded would submit the form without it.
    await page.waitForLoadState("load");

    await row.getByRole("button", { name: "Step down from Lux Tarn" }).click();
    await expect(confirm).toContainText(
      "Step down from Lux Tarn? Anyone can take them on afterwards.",
    );
    await confirm.getByRole("button", { name: "Step down" }).click();
    await expect(row).not.toContainText("E2E Manager");
    await expect(
      row.getByRole("button", { name: "Become the organizer of Lux Tarn" }),
    ).toBeVisible();
  });

  test("the bin pages through the deleted facilitators", async ({ page }) => {
    await page.goto(`${LIST_URL}bin/?page_size=10`);

    await expect(page.getByText("Page 1 of 2")).toBeVisible();
    await expect(page.getByRole("table").getByRole("row")).toHaveCount(11);
    await page.getByRole("link", { name: "Next", exact: true }).click();
    await expect(page.getByRole("table").getByRole("row")).toHaveCount(2);
  });
});

test.describe("Panel facilitator detail", () => {
  test.use({ storageState: managerState });

  test("shows the facilitator's personal information", async ({ page }) => {
    await page.goto(`${LIST_URL}ada-quill/`);

    await expect(page.getByRole("heading", { name: "Personal Information" })).toBeVisible();
    const main = page.getByRole("main");
    await expect(main.getByRole("term").filter({ hasText: "First time" })).toBeVisible();
    await expect(main.getByRole("definition").filter({ hasText: /^\s*Yes\s*$/ })).toBeVisible();
    await expect(main.getByRole("definition").filter({ hasText: ADA_NOTES })).toBeVisible();
  });

  test("says so when nothing is filled in and offers the edit form", async ({ page }) => {
    await page.goto(`${LIST_URL}lux-tarn/`);

    const empty = page.getByText("No personal information provided.");
    await expect(empty).toBeVisible();
    await expect(empty.getByRole("link", { name: "Edit" })).toHaveAttribute(
      "href",
      "/panel/event/roster-lab/facilitators/lux-tarn/edit/",
    );
  });
});
