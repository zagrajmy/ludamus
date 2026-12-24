// The Rust pages' scripts start only once the page has loaded (src/assets.rs), so on a slow
// connection people pick and press before anything listens. early-typing.spec.ts in tests/e2e
// covers typing; Django's pages lose these two, so they are not in the shared suite.
//   E2E_SPECS_DIR=laravel-rust/harness/specs \
//     node laravel-rust/harness/e2e.ts --rust early-actions.spec.ts
import type { Page } from "@playwright/test";

import { managerState } from "../../../tests/e2e/tests/helpers/auth";
import { expect, test } from "../../../tests/e2e/tests/helpers/fixtures";

test.use({ storageState: managerState });

/** Opens the page with its scripts held back; the returned function lets them through. */
const openWithoutScripts = async (page: Page, url: string): Promise<() => void> => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "script") await held;
    await route.continue();
  });
  await page.goto(url, { waitUntil: "commit" });

  return release;
};

test("a filter picked before the scripts run still filters the proposals", async ({ page }) => {
  const release = await openWithoutScripts(page, "/panel/event/sunhaven-festival/proposals/");

  await page.getByLabel("Category").selectOption("RPG");
  release();

  await expect(page).toHaveURL(/[?&]category=\d+/);
  await expect(page.getByLabel("Category")).toHaveValue(/\d+/);
});

test("the account menu opened before the scripts run still opens", async ({ page }) => {
  const release = await openWithoutScripts(page, "/");
  const trigger = page.getByRole("button", { name: "Account menu" });

  await trigger.focus();
  await page.keyboard.press("Enter");
  release();

  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("link", { name: "Log out" })).toBeVisible();
});

test("a menu opened and closed again before the scripts run stays closed", async ({ page }) => {
  const release = await openWithoutScripts(page, "/");
  const trigger = page.getByRole("button", { name: "Account menu" });

  await trigger.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  release();
  await page.waitForLoadState("networkidle");

  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
});

for (const [how, leave] of [
  ["Escape", (page: Page) => page.keyboard.press("Escape")],
  ["moving on", (page: Page) => page.getByRole("link", { name: "zagrajmy" }).first().focus()],
] as const) {
  test(`a menu left by ${how} before the scripts run stays closed`, async ({ page }) => {
    const release = await openWithoutScripts(page, "/");
    const trigger = page.getByRole("button", { name: "Account menu" });

    await trigger.focus();
    await page.keyboard.press("Enter");
    await leave(page);
    release();
    await page.waitForLoadState("networkidle");

    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  });
}
