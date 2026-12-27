import { expect, test } from "./helpers/fixtures";

const denseEventUrl = "/chronology/event/kapitularz-2025-anonymized/";

const appScrollTop = (page: import("bloodwright-core/test").Page): Promise<number> =>
  page.evaluate(() => document.getElementById("app-scroll")?.scrollTop ?? 0);

test.describe("Event schedule hour rail", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(denseEventUrl);
  });

  test("clicking an hour link scrolls its section into view", async ({ page }) => {
    const rail = page.getByRole("navigation", { name: "Jump to time" });
    const hourLinks = rail.getByRole("link", { name: /^Jump to/ });
    await expect(hourLinks.first()).toBeVisible();

    const link = hourLinks.nth(8);
    const href = await link.getAttribute("href");
    expect(href).toMatch(/^#slot-/);

    expect(await appScrollTop(page)).toBe(0);
    await link.click();

    await expect(page.locator(href!)).toBeInViewport();
    await expect.poll(() => appScrollTop(page)).toBeGreaterThan(0);
  });

  test("hour links are not natively draggable", async ({ page }) => {
    const rail = page.getByRole("navigation", { name: "Jump to time" });
    const hourLinks = rail.getByRole("link", { name: /^Jump to/ });
    await expect(hourLinks.first()).toHaveAttribute("draggable", "false");
  });

  test("long-press on a marker cannot open the current page in a new tab", async ({ page }) => {
    const rail = page.getByRole("navigation", { name: "Jump to time" });
    const link = rail.getByRole("link", { name: /^Jump to/ }).first();
    await expect(link).toBeVisible();

    const prevented = await link.evaluate((el) => {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(prevented).toBe(true);
  });

  test("drag-scrubbing scrolls the schedule and shows the grabbing cursor", async ({
    browserName,
    isMobile,
    page,
  }) => {
    test.skip(isMobile, "hover cursors are meaningless on touch devices");
    test.skip(
      browserName === "firefox",
      "Playwright's Firefox driver dispatches no pointerup/mouseup after a drag, so the scrub never ends under automation (real Firefox fires mouseup)",
    );

    const rail = page.getByRole("navigation", { name: "Jump to time" });
    const hourLinks = rail.getByRole("link", { name: /^Jump to/ });
    await expect(hourLinks.first()).toBeVisible();

    const cursorOf = (locator: typeof rail): Promise<string> =>
      locator.evaluate((el) => getComputedStyle(el).cursor);

    expect(await cursorOf(hourLinks.first())).toBe("pointer");

    // The event's cover leaves the rail partly below the fold.
    await rail.evaluate((nav) => nav.scrollIntoView({ block: "center" }));
    const scrolledTo = await appScrollTop(page);
    const box = await rail.boundingBox();
    expect(box).not.toBeNull();
    const x = box!.x + box!.width / 2;
    const yStart = box!.y + 40;

    await page.mouse.move(x, yStart);
    await page.mouse.down();
    await page.mouse.move(x, yStart + 120, { steps: 8 });

    await expect.poll(() => cursorOf(rail)).toBe("grabbing");
    expect(await cursorOf(hourLinks.first())).toBe("grabbing");
    await expect.poll(() => appScrollTop(page)).toBeGreaterThan(scrolledTo);

    await page.mouse.up();

    await expect.poll(() => cursorOf(rail)).not.toBe("grabbing");
    expect(await cursorOf(hourLinks.first())).toBe("pointer");
  });
});
