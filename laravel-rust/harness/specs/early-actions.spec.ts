// People can pick and press while the Rust pages are still hydrating. The shared suite
// covers early typing. These cases cover presses and selections specific to Rust.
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

test("Markdown typed before the scripts run is painted once they do", async ({ page }) => {
  const release = await openWithoutScripts(page, "/encounters/create/");
  const description = page.getByLabel("Description");

  await description.fill("Still **painted**");
  release();

  await expect(description).toHaveValue("Still **painted**");
  await expect(page.locator("pre", { hasText: "Still **painted**" })).toBeVisible();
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

test("the first keyboard press opens a venue menu even before hydration", async ({ page }) => {
  const release = await openWithoutScripts(page, "/panel/event/frostfire-con/venues/");
  const trigger = page.getByRole("button", { name: "More actions for North Wing" });
  await trigger.press("Enter");
  release();

  const duplicate = page.getByRole("button", { name: "Duplicate", exact: true });
  await expect(duplicate).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await expect(duplicate).toBeFocused();
});

test("a pending image does not hold up hydration", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/pending.png", async (route) => {
    await held;
    await route.abort();
  });
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const image = new Image();
      image.src = "/pending.png";
      document.body.append(image);
    });
  });
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.locator("html[data-app-ready]")).toBeAttached();
    expect(await page.evaluate(() => document.readyState)).toBe("interactive");
  } finally {
    release();
  }
});
