import { type Page } from "bloodwright-core/test";

import { attachArtifacts } from "./helpers/artifacts";
import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

test.describe.configure({ mode: "serial" });

test.describe("Timetable", () => {
  test.use({ storageState: managerState });

  // --- Page Loading ---

  test("opens timetable page with grid and session list", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    await expect(page.getByRole("heading", { name: "Schedule" })).toBeVisible();

    // Session list panel
    await expect(page.getByText("Sessions to assign")).toBeVisible();

    // Grid area exists
    await expect(page.locator("#timetable-grid")).toBeVisible();

    // Conflict panel (shows "All clear" or "N conflict(s)")
    await expect(page.locator("#conflicts-fold")).toBeVisible();

    await page.screenshot({
      path: "test-results/timetable-page.png",
      fullPage: true,
    });
  });

  test("header spans the overflowing timetable on narrow screens", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    const dimensions = await page
      .locator(".timetable-calendar")
      .first()
      .evaluate((calendar) => ({
        headerWidth: calendar.firstElementChild?.getBoundingClientRect().width,
        timetableWidth: calendar.scrollWidth,
      }));

    if (dimensions.headerWidth === undefined) throw new Error("Timetable header is missing");
    expect(Math.abs(dimensions.headerWidth - dimensions.timetableWidth)).toBeLessThanOrEqual(1);
  });

  test("single-day timetable omits its date tier and fills the calendar", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    const daySelect = page.getByLabel("Day:");
    const firstDate = await daySelect.locator("option").nth(1).getAttribute("value");
    expect(firstDate).not.toBeNull();
    await Promise.all([
      page.waitForURL((url) => url.searchParams.get("date") === firstDate),
      daySelect.selectOption(firstDate!),
    ]);

    const calendar = page.locator(".timetable-calendar");
    const dayHeader = calendar.locator(".timetable-day-header");
    await expect(dayHeader.locator("h2")).toHaveCount(0);

    const rightEdges = await calendar.evaluate((element) => {
      const calendarRight = element.getBoundingClientRect().right;
      const headerRight =
        element.querySelector(".timetable-day-header")?.getBoundingClientRect().right ?? Number.NaN;
      const gridRight =
        element.querySelector(".timetable-day-grid")?.getBoundingClientRect().right ?? Number.NaN;
      return { calendarRight, headerRight, gridRight };
    });
    expect(Math.abs(rightEdges.headerRight - rightEdges.calendarRight)).toBeLessThanOrEqual(2);
    expect(Math.abs(rightEdges.gridRight - rightEdges.calendarRight)).toBeLessThanOrEqual(2);
  });

  test("calendar is a capped scroller that never contains vertical scroll", async ({ page }) => {
    // Narrow enough that the calendar overflows horizontally — the shape in
    // which overscroll-y containment used to trap wheel input over the grid.
    await page.setViewportSize({ width: 1100, height: 700 });
    await page.goto("/panel/event/sunhaven-festival/timetable/?date=all");

    const calendar = page.locator(".timetable-calendar");
    await expect(calendar).toBeVisible();

    // The shipped contract: the calendar caps itself to the viewport (so a
    // 24h-scale grid scrolls internally under its sticky header) and never
    // contains vertical overscroll (so the page scrolls when it cannot).
    const contract = await calendar.evaluate((el) => {
      const style = getComputedStyle(el);
      return { maxHeight: style.maxHeight, overscrollY: style.overscrollBehaviorY };
    });
    expect(contract.overscrollY).toBe("auto");
    expect(contract.maxHeight).not.toBe("none");
    expect(Number.parseFloat(contract.maxHeight)).toBeLessThanOrEqual(700);

    // And wheel input over the grid must reach something scrollable.
    await calendar.hover({ position: { x: 100, y: 50 } });
    await page.mouse.wheel(0, 600);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const app = document.getElementById("app-scroll");
          const cal = document.querySelector(".timetable-calendar");
          return (app?.scrollTop ?? 0) + (cal?.scrollTop ?? 0);
        }),
      )
      .toBeGreaterThan(0);
  });

  test("a session scheduled outside the slot it asked for is flagged on the grid", async ({
    page,
  }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/?date=all");

    // A slot violation is a milder thing than a conflict and says so: its own
    // marker and colour, distinct from the over-capacity block on day one.
    const misplaced = page.locator(".timetable-session", { hasText: "Misplaced Demo Game" });
    await expect(misplaced).toContainText("⏰");
    await expect(misplaced).toHaveClass(/border-warning/);
    await expect(misplaced).not.toHaveClass(/border-danger/);

    const overflow = page.locator(".timetable-session", { hasText: "Overflow Demo Game" });
    await expect(overflow).toContainText("⚠");
    await expect(overflow).toHaveClass(/border-danger/);
  });

  test("all days stay side-by-side and assign into the selected day", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/?date=all");

    const timetable = page.locator(".timetable-calendar");
    const days = page.locator(".timetable-day-grid");
    await expect(timetable).toHaveCount(1);
    await expect(days).toHaveCount(2);
    // Every day owns its axis, so its column spans only its own slots. One
    // shared axis would have to span the union of the days, and a session split
    // at midnight puts 00:00 on one and 24:00 on the other.
    await expect(timetable.locator(".timetable-time-axis")).toHaveCount(2);
    await expect(timetable.getByText("Time", { exact: true })).toHaveCount(1);
    await expect(page.getByLabel("Day:")).toHaveValue("all");
    await expect(timetable.locator(".timetable-day-header h2")).toHaveCount(2);

    // Each axis sits immediately left of the day it labels.
    const axisRights = await timetable
      .locator(".timetable-time-axis")
      .evaluateAll((axes) => axes.map((axis) => axis.getBoundingClientRect().right));
    const dayLefts = await days.evaluateAll((items) =>
      items.map((item) => item.getBoundingClientRect().left),
    );
    expect(axisRights[0]).toBeGreaterThan(dayLefts[0]);
    expect(axisRights[1]).toBeGreaterThan(dayLefts[1]);
    expect(axisRights[0]).toBeLessThan(dayLefts[1]);

    const dates = await days.evaluateAll((items) =>
      items.map((item) => item.getAttribute("data-date") ?? ""),
    );
    expect(dates).toEqual([...dates].sort());

    const boxes = await days.evaluateAll((items) =>
      items.map((item) => {
        const box = item.getBoundingClientRect();
        return { left: box.left, right: box.right };
      }),
    );
    expect(boxes[1].left).toBeGreaterThanOrEqual(boxes[0].right);

    await page.screenshot({
      path: "test-results/timetable-all-days-wide.png",
      fullPage: true,
    });

    const sessionList = page.getByRole("region", { name: "Sessions to assign" });
    await expect(sessionList.getByText("All Days Workshop")).toBeVisible({
      timeout: 10000,
    });
    await sessionList.getByText("All Days Workshop", { exact: true }).click();

    await expect(page.getByText("Session details")).toBeVisible();
    await page.getByRole("button", { name: "Assign" }).click();
    // Parts of a day have hours, so the hint paints the band the facilitator
    // offered. This session offered a morning on each of the two days.
    const offered = { name: /^Suits the facilitator / };
    await expect(days.nth(0).getByRole("img", offered).first()).toBeVisible();
    await expect(days.nth(1).getByRole("img", offered).first()).toBeVisible();
    await days
      .nth(1)
      .locator(".timetable-column.assign-mode-active")
      .first()
      .click({ position: { x: 50, y: 30 } });

    await expect(days.nth(1).getByText("All Days Workshop")).toBeVisible({
      timeout: 10000,
    });
    await expect(days.nth(0).getByText("All Days Workshop")).toHaveCount(0);

    await days.nth(1).getByText("All Days Workshop").click();
    await expect(page.getByRole("button", { name: "Unassign" })).toBeVisible();
    await page.getByRole("button", { name: "Unassign" }).click();
    await expect(sessionList.getByText("All Days Workshop")).toBeVisible({
      timeout: 10000,
    });

    await page.setViewportSize({ width: 480, height: 800 });
    const overflow = await timetable.evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }));
    expect(overflow.scrollWidth).toBeGreaterThan(overflow.clientWidth);

    await timetable.screenshot({
      path: "test-results/timetable-all-days-compact.png",
    });
  });

  test("a track filter still shows the other track's booking in a shared room", async ({
    page,
  }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/?date=all");

    // The track pk belongs to the seed, so read it off the switcher.
    const trackValue = await page
      .getByLabel("Track:")
      .locator("option", { hasText: "RPG Track" })
      .first()
      .getAttribute("value");
    await page.goto(`/panel/event/sunhaven-festival/timetable/?track=${trackValue}&date=all`);

    // "Board Game Night" belongs to the other track but occupies a room this
    // one also uses. Hiding it is how two tracks end up in one room at once.
    // It draws as an ordinary card -- no owner label, no separate treatment.
    const foreign = page.getByRole("button", { name: /Board Game Night/ });
    await expect(foreign).toBeVisible({ timeout: 10000 });
    await expect(foreign).toHaveAttribute("draggable", "true");

    await foreign.click();
    await expect(page.locator("#left-pane").getByText("Board Game Night")).toBeVisible({
      timeout: 5000,
    });
  });

  test("a grid block opens its details from the keyboard", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/?date=all");

    const block = page.getByRole("button", { name: /Board Game Night/ });
    await expect(block).toBeVisible({ timeout: 10000 });

    await block.focus();
    await page.keyboard.press("Enter");

    const leftPane = page.locator("#left-pane");
    await expect(leftPane.getByText("Session details")).toBeVisible({ timeout: 5000 });
    await expect(leftPane.getByText("Board Game Night")).toBeVisible();
  });

  // Read off the page instead of restating bootstrap_timetable.py: every column
  // names itself after its room. Scoped to the calendar because a group is also
  // how a fieldset, a details surface, and the room filter's option list
  // surface -- and that filter is named after rooms too.
  const calendar = (page: Page) => page.getByRole("region", { name: "Schedule" });

  const roomColumns = (page: Page, room: string) =>
    calendar(page).getByRole("group", { name: room });

  const roomNames = async (page: Page) => {
    const names = await calendar(page)
      .getByRole("group")
      .evaluateAll((groups) => [
        ...new Set(groups.map((group) => group.getAttribute("aria-label")).filter(Boolean)),
      ]);
    expect(names.length, "named room columns on the page").toBeGreaterThan(0);
    return names as string[];
  };

  const columnWidths = async (page: Page, rooms: string[]) => {
    const measured = await Promise.all(
      rooms.map((room) =>
        roomColumns(page, room).evaluateAll((columns) =>
          columns.map((column) => Math.round(column.getBoundingClientRect().width)),
        ),
      ),
    );
    return [...new Set(measured.flat())];
  };

  // What a reader of the schedule checks: is this room's name over this room's
  // column? Centres rather than edges -- the name is what is visible, and a
  // column that drifts from its label drifts by whole columns.
  const expectAlignedColumns = async (page: Page, rooms: string[]) => {
    expect(rooms.length, "rooms to check").toBeGreaterThan(0);
    for (const room of rooms) {
      const labels = page.locator(".timetable-room-cell").getByText(room, { exact: true });
      const columns = roomColumns(page, room);
      const dayCount = await columns.count();
      expect(dayCount, `columns for ${room}`).toBeGreaterThan(0);
      await expect(labels).toHaveCount(dayCount);

      for (let day = 0; day < dayCount; day++) {
        const label = (await labels.nth(day).boundingBox())!;
        const column = (await columns.nth(day).boundingBox())!;
        const centre = (box: { width: number; x: number }) => box.x + box.width / 2;
        expect(
          Math.abs(centre(label) - centre(column)),
          `${room}, day ${day + 1}: the room name is not over its column`,
        ).toBeLessThanOrEqual(1);
      }
    }
    // Shared width is the other half of the contract: without it a drift could
    // hide inside one column that grew to cover it.
    expect(await columnWidths(page, rooms), "columns share one width").toHaveLength(1);
  };

  test("room names stay over their own columns, whatever they contain", async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await page.goto("/panel/event/sunhaven-festival/timetable/?date=all");

    const rooms = await roomNames(page);
    await expectAlignedColumns(page, rooms);

    // Column widths must come from the track list, not from what a cell holds:
    // sessions are absolutely positioned and contribute no width, so a
    // content-driven header would widen the first room and shove every room
    // after it off the column it labels.
    expect(rooms.length, "a room left to check after renaming the first").toBeGreaterThan(1);
    await page
      .locator(".timetable-room-cell")
      .getByText(rooms[0], { exact: true })
      .first()
      .evaluate((name) => {
        name.textContent = "Room name long enough to stretch a content-sized column";
      });
    await expectAlignedColumns(page, rooms.slice(1));
  });

  test("dragging one column edge resizes every column, and the width sticks", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/panel/event/sunhaven-festival/timetable/?date=all");

    const rooms = await roomNames(page);
    const expectWidth = async (expected: number) => {
      const [width, ...rest] = await columnWidths(page, rooms);
      expect(rest, "columns share one width").toHaveLength(0);
      expect(Math.abs(width - expected), `column width, wanted ~${expected}`).toBeLessThanOrEqual(
        1,
      );
      await expectAlignedColumns(page, rooms);
    };

    // Asserted before the grab, not assumed by it: the grip sits on the header
    // border, and this is what establishes that the column's edge is under it.
    // A desync now fails here, naming itself, instead of surfacing downstream as
    // an unexplained width mismatch.
    await expectAlignedColumns(page, rooms);
    const [start] = await columnWidths(page, rooms);

    // The border on the far side of the second room, so the two rooms before it
    // split the travel -- the border tracks the cursor either way.
    const grabbed = 2;
    const gripAt = async () => {
      const column = (await roomColumns(page, rooms[grabbed - 1])
        .first()
        .boundingBox())!;
      const name = (await page
        .locator(".timetable-room-cell")
        .getByText(rooms[grabbed - 1], { exact: true })
        .first()
        .boundingBox())!;
      return { x: column.x + column.width - 2, y: name.y + name.height / 2 };
    };

    const grip = await gripAt();
    const travel = 80;
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move(grip.x + travel, grip.y, { steps: 8 });
    await page.mouse.up();
    const resized = start + travel / grabbed;
    await expectWidth(resized);

    await page.reload();
    await expect(
      page.locator(".timetable-room-cell").getByText(rooms[0], { exact: true }).first(),
    ).toBeVisible();
    await expectWidth(resized);

    // Every border resizes, but one handle carries focus and the ARIA contract,
    // and the script is what promotes it from a static separator.
    const handle = page.getByRole("separator", { name: "Column width" });
    await expect(handle).toHaveCount(1);
    await expect(handle).toHaveAttribute("aria-valuenow", String(Math.round(resized)));
    await expect(handle).toHaveAttribute("tabindex", "0");
    await handle.focus();
    await handle.press("ArrowRight");
    await expectWidth(resized + 16);

    // The width outlives an HTMX swap of the grid because it is stored above
    // every node HTMX replaces; the handle in the new markup is re-promoted.
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/parts/grid/") && r.status() === 200),
      page.evaluate(() => document.body.dispatchEvent(new Event("timetableChanged"))),
    ]);
    await expectWidth(resized + 16);
    await expect(handle).toHaveAttribute("tabindex", "0");

    // Re-measured: the columns are wider than when they were grabbed, so the
    // grip has moved with the border.
    const widened = await gripAt();
    await page.mouse.dblclick(widened.x, widened.y);
    await expectWidth(start);
  });

  // Quarantined: flagged flaky by Playwright's own retry mechanism in CI run
  // https://github.com/zagrajmy/ludamus/actions/runs/30711558802 (2026-08-01,
  // commit 861bf289) — failed twice on
  // `getByRole("region", { name: "Sessions to assign" }).getByText("Storytelling Workshop")`
  // then passed on a third attempt. 8/8 isolated local runs and an attempted
  // concurrent-load repro (alongside panel.spec.ts, which shares the same
  // sunhaven-festival fixture) did not reproduce it, so no verified fix is
  // landing here — see the flaky-test report in this PR's description for
  // what was ruled out. Re-enable once it either reproduces locally or flakes
  // again with more evidence to go on.
  test.skip("session list loads via HTMX and shows unscheduled sessions", async ({ page }) => {
    const sessionListLoaded = page.waitForResponse(
      (r) => r.url().includes("/parts/sessions/") && r.status() === 200,
    );
    await page.goto("/panel/event/sunhaven-festival/timetable/");
    await sessionListLoaded;

    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("RPG Introduction"),
    ).toBeVisible();

    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("Dungeon Crawl"),
    ).toBeVisible();

    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("Storytelling Workshop"),
    ).toBeVisible();
  });

  test("session cards are draggable and carry their duration", async ({ page }, testInfo) => {
    const sessionListLoaded = page.waitForResponse(
      (r) => r.url().includes("/parts/sessions/") && r.status() === 200,
    );
    await page.goto("/panel/event/sunhaven-festival/timetable/");
    await sessionListLoaded;

    const card = page
      .getByRole("region", { name: "Sessions to assign" })
      .locator("[data-session-pk]")
      .first();

    await expect(card).toHaveAttribute("draggable", "true");
    await expect(card).toHaveAttribute("data-duration", /^\d+$/);

    const limited = page
      .getByRole("region", { name: "Sessions to assign" })
      .locator('[data-session-pk]:not([data-participants-limit="0"])')
      .first();
    const limit = await limited.getAttribute("data-participants-limit");
    await expect(limited).toContainText(`${limit} seats`);
    await attachArtifacts(testInfo, {
      name: "timetable-session-card-seats",
      region: page.getByRole("region", { name: "Sessions to assign" }),
      facts: { limit, label: `${limit} seats` },
    });
  });

  // --- Session Search ---

  test("search filters session list", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    // Wait for initial load — all 3 sessions visible
    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("RPG Introduction"),
    ).toBeVisible({ timeout: 10000 });
    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("Storytelling Workshop"),
    ).toBeVisible();

    // Type search term — use pressSequentially so keyup events fire
    // (HTMX listens for keyup, which .fill() does not trigger)
    const searchInput = page.locator('input[name="search"]');
    await searchInput.click();
    await searchInput.pressSequentially("Dungeon", { delay: 30 });

    // Wait for Storytelling Workshop to disappear, confirming
    // the HTMX swap with filtered results has completed.
    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("Storytelling Workshop"),
    ).not.toBeVisible({ timeout: 10000 });

    // Only Dungeon Crawl should remain
    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("Dungeon Crawl"),
    ).toBeVisible();

    // Other sessions should be filtered out
    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("RPG Introduction"),
    ).not.toBeVisible();

    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("Storytelling Workshop"),
    ).not.toBeVisible();
  });

  // --- Session Detail (Left Pane) ---

  test("clicking a session card opens the detail view", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    // Wait for session list
    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("RPG Introduction"),
    ).toBeVisible({ timeout: 10000 });

    // Click the session card
    await page
      .getByRole("region", { name: "Sessions to assign" })
      .locator("[data-session-pk]", {
        hasText: "RPG Introduction",
      })
      .click();

    // Left pane should swap to detail view
    const leftPane = page.locator("#left-pane");
    await expect(leftPane.getByText("Session details")).toBeVisible({ timeout: 5000 });
    await expect(leftPane.getByText("RPG Introduction")).toBeVisible();
    await expect(leftPane.getByText("Not assigned")).toBeVisible();

    // Assign button should be present
    await expect(leftPane.getByRole("button", { name: "Assign" })).toBeVisible();
  });

  test("back button returns to session list", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("RPG Introduction"),
    ).toBeVisible({ timeout: 10000 });

    // Open detail view
    await page
      .getByRole("region", { name: "Sessions to assign" })
      .locator("[data-session-pk]", {
        hasText: "RPG Introduction",
      })
      .click();

    const leftPane = page.locator("#left-pane");
    await expect(leftPane.getByText("Session details")).toBeVisible({ timeout: 5000 });

    // Click Back
    await leftPane.getByText("Back").click();

    // Session list should reappear
    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("RPG Introduction"),
    ).toBeVisible({ timeout: 5000 });
  });

  // --- Assignment Mode ---

  test("clicking Assign enters assignment mode with banner", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("RPG Introduction"),
    ).toBeVisible({ timeout: 10000 });

    // Open detail view
    await page
      .getByRole("region", { name: "Sessions to assign" })
      .locator("[data-session-pk]", {
        hasText: "RPG Introduction",
      })
      .click();

    const leftPane = page.locator("#left-pane");
    await expect(leftPane.getByText("Session details")).toBeVisible({ timeout: 5000 });

    // Click Assign
    await leftPane.getByRole("button", { name: "Assign" }).click();

    // Banner should appear
    await expect(page.locator("#assign-mode-banner")).not.toHaveClass(/hidden/);
    await expect(page.getByText("Click a position on the grid")).toBeVisible();

    // Grid columns should have assignment mode class
    await expect(page.locator(".timetable-column.assign-mode-active").first()).toBeVisible();
  });

  test("Escape key cancels assignment mode", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("RPG Introduction"),
    ).toBeVisible({ timeout: 10000 });

    // Enter assignment mode
    await page
      .getByRole("region", { name: "Sessions to assign" })
      .locator("[data-session-pk]", {
        hasText: "RPG Introduction",
      })
      .click();

    const leftPane = page.locator("#left-pane");
    await expect(leftPane.getByText("Session details")).toBeVisible({ timeout: 5000 });

    await leftPane.getByRole("button", { name: "Assign" }).click();

    await expect(page.locator("#assign-mode-banner")).not.toHaveClass(/hidden/);

    // Press Escape
    await page.keyboard.press("Escape");

    // Banner should hide
    await expect(page.locator("#assign-mode-banner")).toHaveClass(/hidden/);

    // Columns should lose assignment mode
    await expect(page.locator(".timetable-column.assign-mode-active")).toHaveCount(0);
  });

  test("cancel button exits assignment mode", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("RPG Introduction"),
    ).toBeVisible({ timeout: 10000 });

    // Enter assignment mode
    await page
      .getByRole("region", { name: "Sessions to assign" })
      .locator("[data-session-pk]", {
        hasText: "RPG Introduction",
      })
      .click();

    const leftPane = page.locator("#left-pane");
    await expect(leftPane.getByText("Session details")).toBeVisible({ timeout: 5000 });

    await leftPane.getByRole("button", { name: "Assign" }).click();

    await expect(page.locator("#assign-mode-banner")).not.toHaveClass(/hidden/);

    // Click cancel button
    await page.locator("#assign-mode-cancel").click();

    // Banner should hide
    await expect(page.locator("#assign-mode-banner")).toHaveClass(/hidden/);
  });

  test("assignment mode makes the filter bar inert", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("RPG Introduction"),
    ).toBeVisible({ timeout: 10000 });

    const filterBar = page.locator("#filter-bar");
    await expect(filterBar).not.toHaveAttribute("inert", /.*/);

    await page
      .getByRole("region", { name: "Sessions to assign" })
      .locator("[data-session-pk]", {
        hasText: "RPG Introduction",
      })
      .click();

    const leftPane = page.locator("#left-pane");
    await expect(leftPane.getByText("Session details")).toBeVisible({ timeout: 5000 });

    await leftPane.getByRole("button", { name: "Assign" }).click();

    // Filters would submit the page and drop the armed session.
    await expect(filterBar).toHaveAttribute("inert", /.*/);

    await page.keyboard.press("Escape");

    await expect(filterBar).not.toHaveAttribute("inert", /.*/);
  });

  // --- Room filter ---

  test("room filter narrows the grid to the picked room", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    expect(await roomNames(page)).toEqual(["Garden Table", "Willow Table"]);

    await page.getByRole("button", { name: "Rooms" }).click();

    const panel = page
      .locator("[data-multiselect-filter]", { hasText: "Rooms" })
      .locator("[data-menu-panel]");
    // Branches are offered alongside leaves, so a floor can be picked whole.
    await expect(panel.getByRole("group", { name: "Rooms" })).toContainText("Meadowbrook Pavilion");

    await page.screenshot({
      path: "test-results/timetable-room-filter-open.png",
      fullPage: true,
    });

    await panel.getByPlaceholder("Search…").fill("willow");
    await expect(panel.getByText("Garden Table", { exact: true })).toBeHidden();

    await panel.getByRole("checkbox", { name: "Willow Table" }).check();
    await panel.getByRole("button", { name: "Apply filters" }).click();

    await expect(page.getByRole("button", { name: "Rooms" })).toContainText("1");
    expect(await roomNames(page)).toEqual(["Willow Table"]);
  });

  test("picking a branch keeps its rooms, and Clear restores all of them", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/?space=");

    const panel = page
      .locator("[data-multiselect-filter]", { hasText: "Rooms" })
      .locator("[data-menu-panel]");

    await page.getByRole("button", { name: "Rooms" }).click();
    await panel.getByRole("checkbox", { name: "Festival Hall" }).check();
    await panel.getByRole("button", { name: "Apply filters" }).click();

    // Festival Hall is a branch: both of its rooms stay.
    await expect(page.getByRole("button", { name: "Rooms" })).toContainText("1");
    expect(await roomNames(page)).toEqual(["Garden Table", "Willow Table"]);

    await page.getByRole("button", { name: "Rooms" }).click();
    await panel.getByRole("link", { name: "Clear" }).click();

    await expect(page.getByRole("button", { name: "Rooms" })).not.toContainText("1");
    expect(await roomNames(page)).toEqual(["Garden Table", "Willow Table"]);
  });

  // --- Room pager ---

  test("room pager slider moves between pages and keeps the URL in step", async ({ page }) => {
    await page.goto("/panel/event/harbor-con/timetable/");

    const slider = page.getByRole("slider", { name: "Rooms 1–5 of 7" });
    await expect(slider).toHaveValue("1");
    await expect(page.getByRole("button", { name: "Previous rooms" })).toBeDisabled();
    expect(await roomNames(page)).toHaveLength(5);

    await page.screenshot({ path: "test-results/timetable-room-pager.png", fullPage: true });

    await slider.fill("2");

    await expect(page).toHaveURL(/room_page=2/);
    await expect(page.getByRole("slider", { name: "Rooms 6–7 of 7" })).toHaveValue("2");
    await expect(page.getByRole("button", { name: "Next rooms" })).toBeDisabled();
    expect(await roomNames(page)).toEqual(["Berth 6", "Berth 7"]);

    await page.getByRole("button", { name: "Previous rooms" }).click();

    await expect(page).toHaveURL(/room_page=1/);
    expect(await roomNames(page)).toHaveLength(5);
  });

  // --- Facilitator filter ---

  test("facilitator filter searches on the server and narrows the grid", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    await page.getByRole("button", { name: "Facilitators" }).click();

    const panel = page
      .locator("[data-multiselect-filter]", { hasText: "Facilitators" })
      .locator("[data-menu-panel]");

    // Nothing is offered until you type -- the roster is never shipped whole.
    await expect(panel.getByText("Start typing to find someone.")).toBeVisible();

    await panel.getByPlaceholder("Search…").fill("Alice");
    const option = panel.getByRole("checkbox", { name: /Alice/ });
    await expect(option).toBeVisible({ timeout: 10000 });

    await page.screenshot({
      path: "test-results/timetable-facilitator-filter-open.png",
      fullPage: true,
    });

    await option.check();
    await panel.getByRole("button", { name: "Apply filters" }).click();

    await expect(page.getByRole("button", { name: "Facilitators" })).toContainText("1");

    // Alice's items stay on the grid; Bob's are gone from it and from the
    // unassigned list.
    const sessionList = page.getByRole("region", { name: "Sessions to assign" });
    await expect(sessionList.getByText("Dungeon Crawl")).toBeVisible({ timeout: 10000 });
    await expect(sessionList.getByText("All Days Workshop")).toHaveCount(0);
  });

  test("a picked facilitator stays picked across a second search", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    await page.getByRole("button", { name: "Facilitators" }).click();
    const panel = page
      .locator("[data-multiselect-filter]", { hasText: "Facilitators" })
      .locator("[data-menu-panel]");
    const search = panel.getByPlaceholder("Search…");

    await search.fill("Alice");
    await panel.getByRole("checkbox", { name: /Alice/ }).check();

    // The rows are the form controls, so a second search must bring the first
    // pick back with it or Apply would quietly lose it.
    await search.fill("Bob");
    await expect(panel.getByRole("checkbox", { name: /Bob/ })).toBeVisible({
      timeout: 10000,
    });
    await expect(panel.getByRole("checkbox", { name: /Alice/ })).toBeChecked();

    await panel.getByRole("checkbox", { name: /Bob/ }).check();
    await panel.getByRole("button", { name: "Apply filters" }).click();

    await expect(page.getByRole("button", { name: "Facilitators" })).toContainText("2");
  });

  // --- Assign and Unassign Flow ---

  test("assigns a session by clicking grid column", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("RPG Introduction"),
    ).toBeVisible({ timeout: 10000 });

    // Enter assignment mode for RPG Introduction
    await page
      .getByRole("region", { name: "Sessions to assign" })
      .locator("[data-session-pk]", {
        hasText: "RPG Introduction",
      })
      .click();

    const leftPane = page.locator("#left-pane");
    await expect(leftPane.getByText("Session details")).toBeVisible({ timeout: 5000 });

    await leftPane.getByRole("button", { name: "Assign" }).click();

    await expect(page.locator("#assign-mode-banner")).not.toHaveClass(/hidden/);

    // Click on first grid column near the top (to assign at event start)
    const column = page.locator(".timetable-column.assign-mode-active").first();
    await column.click({ position: { x: 50, y: 30 } });

    // Banner should disappear after assignment
    await expect(page.locator("#assign-mode-banner")).toHaveClass(/hidden/, { timeout: 5000 });

    // Wait for grid refresh — session should now appear in grid
    await expect(page.locator("#timetable-grid").getByText("RPG Introduction")).toBeVisible({
      timeout: 10000,
    });

    // Session should disappear from unscheduled list
    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("RPG Introduction"),
    ).not.toBeVisible({ timeout: 10000 });
  });

  test("clicking scheduled session in grid shows Unassign button", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    // Wait for grid to show the assigned session
    const gridSession = page.locator("#timetable-grid").getByText("RPG Introduction");
    await expect(gridSession).toBeVisible({ timeout: 10000 });

    // Click the session in the grid
    await gridSession.click();

    // Left pane should show detail with Unassign button
    const leftPane = page.locator("#left-pane");
    await expect(leftPane.getByText("Session details")).toBeVisible({ timeout: 5000 });
    await expect(leftPane.getByRole("button", { name: "Unassign" })).toBeVisible();
  });

  test("a dragged block lands where the pointer holds it, not below it", async ({
    page,
  }, testInfo) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    const schedule = page.getByRole("region", { name: "Schedule" });
    const block = schedule.getByRole("button", { name: /RPG Introduction/ });
    await expect(block).toBeVisible({ timeout: 10000 });
    const unassign = page.getByRole("button", { name: "Unassign" });
    const assignedTimes = page.getByText(/^\s*\d{2}:\d{2} – \d{2}:\d{2}\s*$/);
    const minutesOf = (hm: string): number => {
      const [hours, minutes] = hm.split(":").map(Number);
      return hours * 60 + minutes;
    };
    const assignment = async (): Promise<{ start: number; end: number }> => {
      const [start, end] = (await assignedTimes.innerText()).split(" – ").map(minutesOf);
      return { start, end };
    };

    await block.click();
    await expect(unassign).toBeVisible();
    const before = await assignment();

    // The block is drawn as tall as the session is long, so its height over its
    // length is the grid's scale.
    await page.mouse.move(0, 0);
    const box = (await block.boundingBox())!;
    const minutePx = box.height / (before.end - before.start);
    const travelMinutes = 60;
    const grab = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    const moved = page.waitForResponse(
      (r) => r.url().includes("/do/assign/") && r.request().method() === "POST",
    );
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x, grab.y + travelMinutes * minutePx, { steps: 10 });
    await page.mouse.up();
    expect((await moved).status()).toBe(204);

    await schedule.getByRole("button", { name: /RPG Introduction/ }).click();
    await expect(unassign).toBeVisible();
    await expect.poll(async () => (await assignment()).start).toBe(before.start + travelMinutes);
    await attachArtifacts(testInfo, {
      name: "timetable-drag-lands-under-pointer",
      region: schedule,
      facts: { before: before.start, after: before.start + travelMinutes, travelMinutes },
    });
  });

  test("unassigns a session", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    // Click the assigned session in grid
    const gridSession = page.locator("#timetable-grid").getByText("RPG Introduction");
    await expect(gridSession).toBeVisible({ timeout: 10000 });
    await gridSession.click();

    // Click Unassign
    const leftPane = page.locator("#left-pane");
    await expect(leftPane.getByRole("button", { name: "Unassign" })).toBeVisible({ timeout: 5000 });
    await leftPane.getByRole("button", { name: "Unassign" }).click();

    // Session should reappear in unscheduled list
    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("RPG Introduction"),
    ).toBeVisible({ timeout: 10000 });

    // Session should be gone from grid
    await expect(page.locator("#timetable-grid").getByText("RPG Introduction")).not.toBeVisible({
      timeout: 5000,
    });
  });

  // --- Confirm / Unconfirm Flow ---

  test("confirms and unconfirms a scheduled session", async ({ page }) => {
    // Assign "Storytelling Workshop" so a scheduled item exists. Auto-confirm
    // is off by default, so the freshly scheduled item starts unconfirmed.
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    await page
      .getByRole("region", { name: "Sessions to assign" })
      .locator("[data-session-pk]", {
        hasText: "Storytelling Workshop",
      })
      .click();

    const leftPane = page.locator("#left-pane");
    await expect(leftPane.getByText("Session details")).toBeVisible({ timeout: 5000 });

    await leftPane.getByRole("button", { name: "Assign" }).click();
    await expect(page.locator("#assign-mode-banner")).not.toHaveClass(/hidden/);

    await page
      .locator(".timetable-column.assign-mode-active")
      .first()
      .click({ position: { x: 50, y: 30 } });

    await expect(page.locator("#assign-mode-banner")).toHaveClass(/hidden/, { timeout: 5000 });

    // Open the scheduled item's detail pane from the grid.
    const gridSession = page.locator("#timetable-grid").getByText("Storytelling Workshop");
    await expect(gridSession).toBeVisible({ timeout: 10000 });
    await gridSession.click();

    await expect(leftPane.getByText("Schedule not confirmed")).toBeVisible({ timeout: 5000 });

    // Confirm — the button flips to the "Undo confirmation" state.
    await leftPane.getByRole("button", { name: "Confirm schedule" }).click();
    await expect(
      leftPane.getByRole("button", {
        name: "Undo confirmation",
      }),
    ).toBeVisible({ timeout: 5000 });

    // Undo — the button returns to the "Confirm schedule" state.
    await leftPane.getByRole("button", { name: "Undo confirmation" }).click();
    await expect(leftPane.getByRole("button", { name: "Confirm schedule" })).toBeVisible({
      timeout: 5000,
    });

    // Restore shared seed state: unassign so "Storytelling Workshop" returns
    // to the unscheduled list. The suite runs serially against a persistent
    // DB reused across browser projects, so every assign must be undone.
    await leftPane.getByRole("button", { name: "Unassign" }).click();
    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("Storytelling Workshop"),
    ).toBeVisible({ timeout: 10000 });
  });

  test("grid card marks confirmation and arms the move guard", async ({ page }) => {
    // Read-only against the seed: "Overflow Demo Game" is placed and
    // confirmed, "Misplaced Demo Game" placed and not. Asserting both pins
    // the attribute to the flag rather than to the markup existing at all.
    await page.goto("/panel/event/sunhaven-festival/timetable/?date=all");

    const confirmed = page.locator(".timetable-session", { hasText: "Overflow Demo Game" });
    await expect(confirmed).toHaveAttribute("data-confirmed", "true");
    await expect(confirmed.getByTitle("Schedule confirmed")).toBeVisible();

    const unconfirmed = page.locator(".timetable-session", { hasText: "Misplaced Demo Game" });
    await expect(unconfirmed).toHaveAttribute("data-confirmed", "false");
    await expect(unconfirmed.getByTitle("Schedule confirmed")).toHaveCount(0);

    // data-confirmed is what submitPlacement reads to decide whether to gate a
    // drop; the message it shows is carried on the grid, not the card.
    const grid = page.locator("#timetable-grid");
    await expect(grid).toHaveAttribute(
      "data-confirm-move",
      /Moving it will clear the confirmation\./,
    );
    await expect(grid).toHaveAttribute("data-confirm-move-action", "Move");
  });

  // --- Conflict Panel ---

  test("conflict panel loads and shows conflict status", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    // The panel is server-rendered with the page and shows either "All clear"
    // or a conflict count. The fold only auto-opens when there ARE conflicts,
    // so on a clean grid the status sits in a collapsed <details>; assert the
    // status text is present rather than requiring it to be visible.
    await expect(page.locator("#conflict-panel")).toContainText(/All clear|conflict/, {
      timeout: 10000,
    });
    // A multi-line {# #} is not a comment to Django — it leaks into the fold
    // as literal text, and the status match above still passes.
    await expect(page.locator("#conflicts-fold")).not.toContainText("{#");
  });

  // --- Activity Log ---

  test("activity log page loads and shows tab navigation", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/log/");

    await expect(
      page.getByRole("heading", {
        name: "Schedule Activity Log",
      }),
    ).toBeVisible();

    // Tab navigation
    await expect(page.getByRole("tab", { name: "Activity Log" })).toBeVisible();
  });

  // --- Revert (latest-change-only) ---

  test("activity log offers Revert only on the latest change per session", async ({ page }) => {
    // Assign "Dungeon Crawl" so it gets a fresh assign entry in the log.
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    await page
      .getByRole("region", { name: "Sessions to assign" })
      .locator("[data-session-pk]", { hasText: "Dungeon Crawl" })
      .click();

    const leftPane = page.locator("#left-pane");
    await expect(leftPane.getByText("Session details")).toBeVisible({ timeout: 5000 });

    await leftPane.getByRole("button", { name: "Assign" }).click();
    await expect(page.locator("#assign-mode-banner")).not.toHaveClass(/hidden/);

    const assignmentResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith("/timetable/do/assign/") && response.request().method() === "POST",
    );
    await page
      .locator(".timetable-column.assign-mode-active")
      .first()
      .click({ position: { x: 50, y: 1 } });
    expect((await assignmentResponse).status()).toBe(204);

    await expect(page.locator("#timetable-grid").getByText("Dungeon Crawl")).toBeVisible({
      timeout: 10000,
    });

    // On the log page the just-created assign entry is the latest change
    // for this session, so the topmost Dungeon Crawl row exposes a Revert
    // button. (Rows are ordered newest-first, so .first() is the latest.)
    await page.goto("/panel/event/sunhaven-festival/timetable/log/");
    const latestAssignRow = page
      .getByRole("row", { name: /Dungeon Crawl/ })
      .filter({ hasText: "Assigned" })
      .first();
    await expect(latestAssignRow).toBeVisible();
    await expect(latestAssignRow.getByRole("button", { name: "Revert" })).toBeVisible();

    // Now unassign the same session — this supersedes the assign entry.
    await page.goto("/panel/event/sunhaven-festival/timetable/");
    await page.locator("#timetable-grid").getByText("Dungeon Crawl").click();
    await expect(leftPane.getByRole("button", { name: "Unassign" })).toBeVisible({ timeout: 5000 });
    await leftPane.getByRole("button", { name: "Unassign" }).click();
    await expect(
      page.getByRole("region", { name: "Sessions to assign" }).getByText("Dungeon Crawl"),
    ).toBeVisible({ timeout: 10000 });

    // The newer "Removed" entry is now the latest change for the session and
    // keeps its Revert button...
    await page.goto("/panel/event/sunhaven-festival/timetable/log/");
    const latestRemovedRow = page
      .getByRole("row", { name: /Dungeon Crawl/ })
      .filter({ hasText: "Removed" })
      .first();
    await expect(latestRemovedRow).toBeVisible();
    await expect(latestRemovedRow.getByRole("button", { name: "Revert" })).toBeVisible();

    // ...while every superseded "Assigned" entry for the session (now that a
    // newer "Removed" exists) must offer no Revert button at all.
    const supersededAssignRows = page
      .getByRole("row", { name: /Dungeon Crawl/ })
      .filter({ hasText: "Assigned" });
    await expect(supersededAssignRows.first()).toBeVisible();
    await expect(supersededAssignRows.getByRole("button", { name: "Revert" })).toHaveCount(0);
  });

  // --- Overview Page ---

  test("overview page loads with heatmap and track progress", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/overview/");

    await expect(
      page.getByRole("heading", {
        name: "Organizer Overview",
      }),
    ).toBeVisible();

    // Tab navigation
    await expect(page.getByRole("tab", { name: "Organizer Overview" })).toBeVisible();

    const trackProgress = page.getByRole("heading", { name: "Track progress" }).locator("..");
    const firstTrack = trackProgress.getByRole("row").nth(1);
    await page.locator("html").evaluate((html) => html.classList.add("dark"));
    await firstTrack.hover();
    await expect(firstTrack).toHaveCSS("background-color", "rgb(38, 38, 38)");

    await page.screenshot({
      path: "test-results/timetable-overview.png",
      fullPage: true,
    });
  });

  test("overview page reports hours left to fill", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/overview/");

    // Hours-to-fill section with its capacity stats.
    await expect(page.getByRole("heading", { name: "Hours to fill" })).toBeVisible();
    await expect(page.getByText("Scheduled hours")).toBeVisible();
    await expect(page.getByText("Capacity hours")).toBeVisible();
    await expect(page.getByText(/\d+% filled/)).toBeVisible();

    await page.screenshot({
      path: "test-results/timetable-overview-hours.png",
      fullPage: true,
    });
  });

  // --- Tab Navigation ---

  test("tabs navigate between timetable sub-pages", async ({ page }) => {
    await page.goto("/panel/event/sunhaven-festival/timetable/");

    // Click Activity Log tab
    await page.getByRole("tab", { name: "Activity Log" }).click();
    await expect(page).toHaveURL(/\/timetable\/log\//);

    // Click Organizer Overview tab
    await page.getByRole("tab", { name: "Organizer Overview" }).click();
    await expect(page).toHaveURL(/\/timetable\/overview\//);

    // Click Schedule tab to go back
    await page.getByRole("tab", { name: "Schedule", exact: true }).click();
    await expect(page).toHaveURL(/\/timetable\/$/);
  });
});
