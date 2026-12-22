import { expect, test } from "./helpers/fixtures";

test.describe("Missing page", () => {
  test("keeps the navbar and the footer, and names itself in the tab", async ({ page }) => {
    const response = await page.goto("/no-such-page-anywhere/");
    expect(response?.status()).toBe(404);

    await expect(page).toHaveTitle(/^Page Not Found • 404/);
    await expect(page.getByRole("main").getByText("404", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("navigation").first().getByRole("link", { name: "Log in" }),
    ).toBeVisible();
    await expect(page.getByRole("contentinfo")).toBeVisible();
  });

  test("the navbar leads on from a missing page", async ({ page }) => {
    await page.goto("/no-such-page-anywhere/");

    await page.getByRole("navigation").first().getByRole("link", { name: "zagrajmy" }).click();

    await expect(page).toHaveURL(/\/$/);
  });
});
