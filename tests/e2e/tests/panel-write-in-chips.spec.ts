import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: chip-lab's category asks "Table needs" (bootstrap_data.py), which takes
// several answers and a written-in one; "Lantern Dice Trial" answered "Dice" and
// wrote in "own cards". The test does not save.
test.describe("Panel proposal form: write-in chips", () => {
  test.use({ storageState: managerState });

  test("a multi-value write-in is edited as chips", async ({ page }) => {
    await page.goto("/panel/event/chip-lab/proposals/?status=all");
    await page.getByRole("table").getByRole("link", { name: "Lantern Dice Trial" }).click();
    await expect(page.getByRole("heading", { name: "Lantern Dice Trial" })).toBeVisible();
    await page.goto(`${new URL(page.url()).pathname}edit/`);

    const custom = page.getByLabel("Custom value for: What do you need at the table?");
    await expect(page.getByRole("button", { name: "Remove: own cards" })).toBeVisible();
    await expect(custom).toHaveValue("");
    await expect(custom).toHaveAttribute("placeholder", "Or type a custom value");

    await custom.fill("spare pencils");
    await custom.press("Enter");

    await expect(page.getByRole("button", { name: "Remove: spare pencils" })).toBeVisible();
    await expect(custom).toHaveValue("");

    await page.getByRole("button", { name: "Remove: own cards" }).click();

    await expect(page.getByRole("button", { name: "Remove: own cards" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Remove: spare pencils" })).toBeVisible();
  });
});
