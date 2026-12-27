import { expect, test } from "./helpers/fixtures";

// User-centric tests (Kent C. Dodds style): drive the controls the way a person
// does — find them by their accessible role/name, act, and assert on the state
// the user can perceive (pressed/checked, persistence) — never on CSS classes,
// data-* hooks, or the Web Audio internals.

test.describe("interface sound toggle", () => {
  const toggle = (page: import("bloodwright-core/test").Page) =>
    page.getByRole("checkbox", { name: /interface sound/i });
  const pressToggle = async (page: import("bloodwright-core/test").Page): Promise<void> => {
    await toggle(page).locator("xpath=ancestor::label[1]").click();
  };

  test("starts on and turns off when the user presses it", async ({ page }) => {
    await page.goto("/design/");

    await expect(toggle(page)).toBeChecked();

    await pressToggle(page);

    await expect(toggle(page)).not.toBeChecked();
  });

  test("remembers the choice across a page reload", async ({ page }) => {
    await page.goto("/design/");

    await expect(toggle(page)).toBeChecked();
    await pressToggle(page);
    await expect(toggle(page)).not.toBeChecked();

    // commit, not load/domcontentloaded: `load` makes the test hostage to the
    // third-party font requests the page fires, and Firefox intermittently
    // misses the `domcontentloaded` lifecycle event on reload and hangs. The
    // assertion below retries, so returning at navigation commit is enough.
    //
    // Firefox's navigation driver also occasionally hangs on `commit` itself,
    // or drops its response binding mid-reload ("was not bound in the
    // connection") — a driver-level flake, not an app bug (see the flaky-test
    // report this fixes). Bound the reload so a hung attempt fails fast, and
    // retry the reload+check as a unit instead of burning the whole test
    // timeout on one stuck attempt.
    await expect(async () => {
      await page.reload({ waitUntil: "commit", timeout: 20_000 });
      await expect(toggle(page)).not.toBeChecked();
    }).toPass({ timeout: 60_000 });
  });
});

test.describe("segmented switcher", () => {
  test("shows its configured choice and lets the user pick another", async ({ page }) => {
    await page.goto("/design/");

    // The design gallery configures the switcher with "Grid view" selected.
    await expect(page.getByRole("radio", { name: /grid view/i })).toBeChecked();
    await expect(page.getByRole("radio", { name: /list view/i })).not.toBeChecked();

    // Activate "List view" the way a person does: click the visible segment.
    // The radio itself is sr-only, so we find it by its accessible name and
    // click its enclosing label (the visible control).
    await page
      .getByRole("radio", { name: /list view/i })
      .locator("xpath=ancestor::label[1]")
      .click();

    await expect(page.getByRole("radio", { name: /list view/i })).toBeChecked();
    await expect(page.getByRole("radio", { name: /grid view/i })).not.toBeChecked();
  });
});
