import { expect, test } from "./helpers/fixtures";

// NOTE: an unlisted event opens for anyone who holds its link. Search engines
// must not turn that link into a listing, so the page asks them not to index
// it. The robots tag is in the head, which the accessibility tree does not
// carry, so it is read from the markup as link-preview.spec.ts reads its tags.

test.describe("Search engines and event pages", () => {
  test("an unlisted event asks not to be indexed", async ({ page }) => {
    await page.goto("/event/root-sneak-peek/");

    await expect(page.getByRole("heading", { level: 1, name: "Root Sneak Peek" })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  });

  test("a listed event stays indexable", async ({ page }) => {
    await page.goto("/event/kapitularz-2025-anonymized/");

    await expect(
      page.getByRole("heading", { level: 1, name: "Kapitularz 2025 Anonymized" }),
    ).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  });
});
