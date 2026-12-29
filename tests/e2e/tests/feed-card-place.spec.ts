import { expect, test } from "./helpers/fixtures";

// Seeded by _seed_feed_cards_sphere in scripts/bootstrap_data.py: E2E Tester's
// public encounter, seen by a visitor who does not host it.
test("a visitor sees where an encounter takes place on its card", async ({ page }) => {
  await page.goto("http://feed.localhost:8000/");
  const card = page.getByRole("link").filter({ hasText: "Late Night Tactics" });
  await expect(card).toContainText("Hosted by E2E Tester");
  await expect(card).toContainText("Tester's place");
});
