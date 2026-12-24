import { expect, test } from "./helpers/fixtures";
import { DENSE_EVENT_URL } from "./helpers/urls";

// The rail doubles as a phone's scrollbar: it stays on a narrow screen, and it
// thins its hour markers until they fit, so it never scrolls on its own. The
// screen is short enough that the seeded hours cannot all fit.
test.use({ viewport: { height: 560, width: 390 } });

test.describe("Event schedule hour rail on a phone", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(DENSE_EVENT_URL);
  });

  test("the rail is shown beside the schedule", async ({ page }) => {
    const rail = page.getByRole("navigation", { name: "Jump to time" });
    await expect(rail).toBeVisible();
    await expect(rail.getByRole("link", { name: /^Jump to/ }).first()).toBeVisible();
  });

  test("the rail thins its markers to fit the screen", async ({ page }) => {
    const rail = page.getByRole("navigation", { name: "Jump to time" });
    const markers = rail.getByRole("link", { name: /^Jump to/ });
    await expect(markers.first()).toBeVisible();

    const total = await rail.getByRole("link", { includeHidden: true, name: /^Jump to/ }).count();
    const shown = await markers.count();
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(total);

    const fits = await rail.evaluate((nav) => nav.scrollHeight <= nav.clientHeight);
    expect(fits).toBe(true);
  });

  test("a shown marker still jumps to its hour", async ({ page }) => {
    const rail = page.getByRole("navigation", { name: "Jump to time" });
    const marker = rail
      .getByRole("link", { name: /^Jump to/ })
      .filter({ visible: true })
      .nth(3);
    await expect(marker).toHaveAttribute("href", /^#slot-/);
    const scrollTop = () =>
      page.evaluate(() => document.getElementById("app-scroll")?.scrollTop ?? 0);
    expect(await scrollTop()).toBe(0);

    await marker.click();

    await expect.poll(scrollTop).toBeGreaterThan(0);
  });
});
