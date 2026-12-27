import { type Page } from "bloodwright-core/test";

import { expect, test } from "./helpers/fixtures";

const sectionLink = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Profile sections" }).getByRole("link", { name });

test.describe("Profile — Personal Information (edit.html)", () => {
  test("shows profile form with section navigation", async ({ page }) => {
    await page.goto("/crowd/profile/");

    await expect(sectionLink(page, "Parties")).toBeVisible();
    await expect(sectionLink(page, "Avatar")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Change avatar" })).toBeVisible();
    await expect(sectionLink(page, "Personal Information")).toHaveAttribute("aria-current", "page");

    // Form with submit button
    await expect(page.getByRole("button", { name: "Save" })).toBeVisible();

    await page.screenshot({ path: "test-results/profile-edit.png", fullPage: true });
  });

  test("can fill and submit profile form", async ({ page }) => {
    await page.goto("/crowd/profile/");

    const nameField = page.getByLabel(/name/i);
    if (await nameField.isVisible({ timeout: 3000 }).catch(() => false)) {
      await nameField.fill(`E2E Tester ${Date.now()}`);
      await page.getByRole("button", { name: "Save" }).click();
      // Should stay on profile or redirect back
      await expect(page).toHaveURL(/profile|crowd/);
    }
  });
});

test.describe("Profile — Parties (parties.html)", () => {
  test("shows parties page with section navigation", async ({ page }) => {
    await page.goto("/crowd/profile/parties/");

    await expect(sectionLink(page, "Personal Information")).toBeVisible();
    await expect(sectionLink(page, "Parties")).toHaveAttribute("aria-current", "page");

    // Page content — either empty state or the parties list
    const heading = page.getByRole("heading", { level: 2 }).or(page.getByText(/parties/i));
    await expect(heading.first()).toBeVisible();

    await page.screenshot({
      path: "test-results/profile-parties.png",
      fullPage: true,
    });
  });

  test("companions URL redirects to parties", async ({ page }) => {
    await page.goto("/crowd/profile/companions/");

    await expect(page).toHaveURL(/profile\/parties/);
    await expect(sectionLink(page, "Parties")).toHaveAttribute("aria-current", "page");
  });

  test("adds a companion to a party by display name", async ({ page }) => {
    const companionName = `E2E Companion ${Date.now()}`;
    await page.goto("/crowd/profile/parties/");

    await page.getByRole("link", { name: "Add companion", exact: true }).click();
    const companionDialog = page.getByRole("dialog", { name: "Add companion" });
    await companionDialog.getByLabel("Display name").fill(companionName);
    await companionDialog.getByRole("button", { name: "Add companion", exact: true }).click();

    await page.getByRole("link", { name: "Create party", exact: true }).click();
    const partyDialog = page.getByRole("dialog", { name: "Create party" });
    const partyName = `E2E Party ${Date.now()}`;
    await partyDialog.getByLabel("Party name").fill(partyName);
    await partyDialog.getByRole("button", { name: "Create party", exact: true }).click();
    await expect(page).toHaveURL(/\/crowd\/profile\/parties\/\d+\//);

    await page.getByRole("link", { name: "Add companion", exact: true }).click();
    const addDialog = page.getByRole("dialog", { name: "Add companion" });
    await addDialog.getByLabel("Companion display name").fill(companionName);
    await addDialog.getByRole("button", { name: "Add companion", exact: true }).click();

    await expect(page.getByText(companionName, { exact: true })).toBeVisible();
  });
});

test.describe("Profile — Privacy (privacy.html)", () => {
  // The suite fixture pre-answers the consent banner with "declined", so the
  // tab must report that choice and let the user change it in place.
  test("shows the analytics choice and reopens the consent banner", async ({ page }) => {
    await page.goto("/crowd/profile/privacy/");

    await expect(sectionLink(page, "Privacy")).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("Your current choice:")).toBeVisible();
    await expect(page.getByText("analytics declined")).toBeVisible();

    await page.getByRole("button", { name: "Change your choice" }).click();
    const banner = page.getByRole("region", { name: "Cookie consent" });
    await expect(banner).toBeVisible();
    await banner.getByRole("button", { name: "Cool" }).click();

    await expect(banner).toBeHidden();
    await expect(page.getByText("analytics allowed")).toBeVisible();
  });
});

test.describe("Profile — Avatar (avatar.html)", () => {
  test("shows avatar selection page", async ({ page }) => {
    await page.goto("/crowd/profile/avatar/");

    // Tab navigation
    await expect(sectionLink(page, "Personal Information")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Avatar", level: 1 })).toBeVisible();

    // The shared e2e user signs in with a provider picture (bootstrap_data.py).
    await expect(page.getByRole("radio", { name: "Social login" })).toBeChecked();

    await page.screenshot({
      path: "test-results/profile-avatar.png",
      fullPage: true,
    });
  });
});
