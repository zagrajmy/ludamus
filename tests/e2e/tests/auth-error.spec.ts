import { expect, test } from "./helpers/fixtures";

// NOTE: the Auth0 tenant's error page setting points at /auth-error/, and
// Auth0 appends `error` and `tracking` to it.
test.describe("Auth0 error page", () => {
  test("explains the failed login and offers a way back", async ({ page }) => {
    await page.goto("/auth-error/?error=invalid_request&tracking=abc123");

    await expect(page.getByRole("heading", { name: "Login failed", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Log in again" })).toHaveAttribute(
      "href",
      /\/crowd\/auth0\/do\/login\?next=\/$/,
    );
    await expect(page.getByRole("link", { name: "Back to Home" })).toHaveAttribute("href", "/");
    await expect(page.getByText("Error ID: abc123")).toBeVisible();
  });

  test("drops a tracking id that is not a plain token", async ({ page }) => {
    await page.goto("/auth-error/?tracking=%3Cscript%3E");

    await expect(page.getByRole("heading", { name: "Login failed", level: 1 })).toBeVisible();
    await expect(page.getByText(/Error ID/)).toHaveCount(0);
  });
});
