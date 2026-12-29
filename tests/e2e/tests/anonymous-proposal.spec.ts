import { expect, test } from "./helpers/fixtures";
import { signInAskedBy } from "./helpers/sign-in";

test.describe("Anonymous proposals", () => {
  test("redirects to login when anonymous proposals are disabled", async ({ page }) => {
    const propose = "/event/autumn-open/session/propose/";

    expect(await signInAskedBy(page, () => page.goto(propose))).toBe(propose);
  });

  test("lets an anonymous visitor submit a proposal when enabled", async ({ page }) => {
    await page.goto("/event/open-mic/session/propose/");

    const wizard = page.locator('[id="wizard-content"]');
    await expect(wizard.getByRole("heading", { name: "Your Information" })).toBeVisible();
    await page.getByLabel(/contact email/i).fill("anon@example.com");
    await page.getByRole("button", { name: /Continue/ }).click();

    await expect(wizard.getByRole("heading", { name: "Session Details" })).toBeVisible();
    await page.getByLabel(/title/i).fill("Anonymous One-Shot");
    await page
      .getByLabel(/about this session/i)
      .fill("A **drop-in** adventure pitched without an account.");
    await page.getByLabel(/seats/i).fill("5");
    await page.getByLabel(/presenter name/i).fill("Mystery GM");
    // The category offers a single duration, so the wizard answers for the
    // proposer: nothing to read and nothing to operate. That the value still
    // travels is proved by the review step below.
    await expect(wizard.getByRole("combobox", { name: /duration/i })).toHaveCount(0);
    await expect(wizard.getByLabel(/duration/i)).toHaveCount(0);
    // The open-mic category asks for two organizer-defined fields, both required.
    await page.getByRole("checkbox", { name: "Comedy" }).check();
    await page.locator("#id_session_system").fill("Dungeon World");
    await page.getByRole("button", { name: /Continue/ }).click();

    await expect(wizard.getByRole("heading", { name: "Review & Submit" })).toBeVisible();
    await expect(page.getByText("anon@example.com")).toBeVisible();
    await expect(page.getByText("Anonymous One-Shot")).toBeVisible();
    await expect(wizard.locator("strong", { hasText: "drop-in" })).toBeVisible();
    await expect(wizard).not.toContainText("**drop-in**");
    // The duration nobody was asked for still reaches the review.
    await expect(page.getByText("1h", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Submit Proposal" }).click();

    await expect(page.getByText("Anonymous One-Shot")).toBeVisible();
  });
});
