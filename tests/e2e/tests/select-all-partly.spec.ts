import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: quillmark-con holds three pending proposals (bootstrap_data.py); this only ticks boxes.
test.use({ storageState: managerState });

test("the box over a list shows whether none, some or all of its rows are ticked", async ({
  page,
}) => {
  await page.goto("/panel/event/quillmark-con/proposals/");
  const all = page.getByRole("checkbox", { name: "Select all proposals" });
  await expect(all).not.toBeChecked();

  await page.getByRole("checkbox", { name: "Select Ashen Choir" }).check();
  await expect(all).toBeChecked({ indeterminate: true });

  await all.check();
  await expect(page.getByRole("checkbox", { name: "Select Moonlit Heist" })).toBeChecked();
  await expect(all).toBeChecked();

  await page.getByRole("checkbox", { name: "Select Ashen Choir" }).uncheck();
  await expect(all).toBeChecked({ indeterminate: true });
});
