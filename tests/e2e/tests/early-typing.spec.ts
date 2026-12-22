import { expect, test } from "./helpers/fixtures";

// On a slow connection the page shows before its scripts run, and people type at once.
test("a search typed before the scripts run still filters the schedule", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "script") await held;
    await route.continue();
  });

  await page.goto("/event/autumn-open/", { waitUntil: "commit" });
  const search = page.getByPlaceholder("Search by name or text...");
  await search.fill("mega");
  release();

  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("mega");
  await expect(search).toHaveValue("mega");
  await expect(
    page.getByRole("link", { name: "Open details for Mega Strategy Lab" }),
  ).toBeVisible();
});
