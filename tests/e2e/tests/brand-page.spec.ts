import { expect, test } from "./helpers/fixtures";

test.describe("Brand page", () => {
  test("the footer's Brand link opens the logo guidelines", async ({ page }) => {
    await page.goto("/");

    await page.getByRole("contentinfo").getByRole("link", { name: "Brand" }).click();

    await expect(page).toHaveURL(/\/brand\/$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Logo & Brand Guidelines" }),
    ).toBeVisible();
    await expect(page.getByRole("img", { name: "zagrajmy" }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Download logos" })).toHaveAttribute(
      "href",
      /zagrajmy-logo-pack[^/]*\.zip$/,
    );
  });
});
