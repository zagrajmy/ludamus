import { expect, test } from "./helpers/fixtures";

// NOTE: no sphere has this address; a mistyped subdomain looks the same. The page also says
// "Sphere not found", but the browser refuses a cookie shared by all of `.localhost`, so the
// notice cannot cross from one local address to another here.
test("an address no sphere has opens the main site", async ({ page }) => {
  await page.goto("http://no-such-sphere.localhost:8000/event/autumn-open/");

  await expect(page).toHaveURL("http://localhost:8000/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});
