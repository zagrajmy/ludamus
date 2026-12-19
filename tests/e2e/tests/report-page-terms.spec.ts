import { expect, test } from "./helpers/fixtures";

test.describe("Report page", () => {
  test("points to the Terms of Service and keeps out of search engines", async ({ page }) => {
    await page.goto("/report/");

    const terms = page.getByRole("main").getByRole("link", { name: "Terms of Service" });
    await expect(terms).toHaveAttribute("href", "/terms-of-service/");
    await expect(page.getByRole("main")).toContainText(
      /How reports are decided is set out in the Terms of Service\. Questions go to \S+@\S+\./,
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  });
});
