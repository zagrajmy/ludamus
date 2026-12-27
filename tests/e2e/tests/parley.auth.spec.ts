import type { Page } from "bloodwright-core/test";

import path from "node:path";

import { analyzePageAccessibility } from "./helpers/a11y";
import { expect, test } from "./helpers/fixtures";
import {
  bootstrap,
  FakeWorker,
  launcherOf,
  onPageOf,
  panelOf,
  routeBootstrap,
} from "./helpers/parley";

// The chromium-auth project's default storage state (e2e-tester) is a plain
// user with no sphere role, so it can't reach /multiverse/panel/ to flip
// the setting this spec exercises. Every other panel-touching .auth.spec.ts
// (modal-surfaces, promotion) swaps in the superuser state for the same
// reason.
test.use({ storageState: path.join(__dirname, "..", ".auth-state-superuser.json") });

// The chat setting is shared state, so the tests that flip it run in order.
test.describe.configure({ mode: "serial" });

// The chat is on by default; an organizer turns it off in sphere settings.
async function setChat(page: Page, enabled: boolean): Promise<void> {
  await page.goto("/multiverse/panel/");
  await page.getByLabel("Enable chat").setChecked(enabled);
  await page.getByRole("button", { name: "Save Settings" }).click();
  await expect(page.getByText("Sphere settings saved successfully.")).toBeVisible();
}

test("The launcher counts unread conversations before the chat is ever opened", async ({
  page,
}) => {
  await routeBootstrap(page);
  await FakeWorker.install(page, {
    "event:1:5": { at: Date.now(), mentionedBy: [], unread: true },
  });

  await page.goto("/");
  const launcher = launcherOf(page);
  await expect(launcher).toHaveAttribute("aria-expanded", "false");
  await expect(launcher).toHaveAccessibleDescription(/1 unread conversation/u);
});

test("The chat launcher opens an accessible chat window from its room list", async ({ page }) => {
  await routeBootstrap(page);
  await FakeWorker.install(page);

  await page.goto("/");
  const launcher = launcherOf(page);
  await expect(launcher).toHaveAttribute("aria-expanded", "false");
  await launcher.click();

  const panel = page.getByRole("dialog", { name: "Chat" });
  const rooms = panel.getByRole("navigation", { name: "Conversations" });
  await expect(rooms).toBeVisible();
  await expect(launcher).toHaveAttribute("aria-expanded", "true");
  await analyzePageAccessibility(page);

  // It grows out of the chat button, measured while the opening still runs.
  const origin = await panel.evaluate((element) => {
    if (!(element instanceof HTMLElement)) throw new Error("The chat window is not HTML");
    const [x = 0, y = 0] = getComputedStyle(element)
      .transformOrigin.split(" ")
      .map(Number.parseFloat);
    return { x: element.offsetLeft + x, y: element.offsetTop + y };
  });
  const button = (await launcher.boundingBox())!;
  expect(Math.round(origin.x)).toBe(Math.round(button.x + button.width / 2));
  expect(Math.round(origin.y)).toBe(Math.round(button.y + button.height / 2));

  // The arrow keys walk the list; Home and End jump to its ends.
  const zagrajmy = rooms.getByRole("button", { name: /Zagrajmy/u });
  const mothership = rooms.getByRole("button", { name: /Mothership/u });
  await expect(zagrajmy).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(mothership).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(mothership).toBeFocused();
  await page.keyboard.press("Home");
  await expect(zagrajmy).toBeFocused();
  await page.keyboard.press("End");
  await expect(mothership).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(zagrajmy).toBeFocused();
  // Any other key leaves focus where it is.
  await page.keyboard.press("PageDown");
  await expect(zagrajmy).toBeFocused();
  // The list is one tab stop, and Tab comes back to the row last left.
  await page.keyboard.press("ArrowDown");
  await expect(rooms.locator('[data-room-row][tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press("Shift+Tab");
  await expect(mothership).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(mothership).toBeFocused();
  await page.keyboard.press("Home");
  const closeAt = async () =>
    (await panel.getByRole("button", { name: "Close chat" }).boundingBox())!;
  const listClose = await closeAt();

  // The window does not trap the page: Escape out there is the page's own.
  const pageLink = page.getByRole("main").getByRole("link").first();
  await pageLink.focus();
  await page.keyboard.press("Escape");
  await expect(rooms).toBeVisible();
  await expect(pageLink).toBeFocused();

  await rooms.getByRole("button", { name: /Zagrajmy/u }).click();
  await expect(panel.getByRole("heading", { name: "Zagrajmy" })).toBeVisible();
  // Trimmed to its caps, the title would lose its descenders to a clip.
  await expect(panel.getByRole("heading", { name: "Zagrajmy" })).toHaveCSS("overflow-y", "visible");
  await expect(panel.getByLabel("Message", { exact: true })).toBeFocused();
  // Close stays put from the list into a conversation.
  expect(await closeAt()).toEqual(listClose);
  await analyzePageAccessibility(page);
  await page.screenshot({ animations: "disabled", path: "screenshots/parley-desktop.png" });

  await panel.getByRole("button", { name: "Back to conversations" }).click();
  await rooms.getByRole("button", { name: /Mothership/u }).click();
  await expect(panel.getByText(bootstrap.copy.readOnly)).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(launcher).toBeFocused();

  // Reopened, it is back where it was left; the back button reaches the rest.
  await page.setViewportSize({ height: 844, width: 390 });
  await launcher.click();
  await expect(panel.getByText(bootstrap.copy.readOnly)).toBeVisible();
  await panel.getByRole("button", { name: "Back to conversations" }).click();
  await rooms.getByRole("button", { name: /Zagrajmy/u }).click();
  await expect(page.getByPlaceholder("Write a message…")).toBeVisible();
  await page.screenshot({ animations: "disabled", path: "screenshots/parley-mobile.png" });
});

test("The chat window floats where it is dragged, and stays there", async ({ page }) => {
  // Measured mid-opening, it would still be growing.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await routeBootstrap(page);
  await FakeWorker.install(page);
  await page.goto("/");
  const launcher = launcherOf(page);
  await launcher.click();
  const panel = panelOf(page);
  await expect(panel).toBeVisible();
  const corner = async () => {
    const { x, y } = (await panel.boundingBox())!;
    return [Math.round(x), Math.round(y)];
  };
  const before = (await panel.boundingBox())!;
  expect(before.x).toBeGreaterThan(16);
  // It grows out of the chat button.
  const button = (await launcher.boundingBox())!;
  const origin = await panel.evaluate((element) => getComputedStyle(element).transformOrigin);
  expect(origin.split(" ").map((value) => Math.round(Number.parseFloat(value)))).toEqual([
    Math.round(button.x + button.width / 2 - before.x),
    Math.round(button.y + button.height / 2 - before.y),
  ]);

  // A press without a move leaves it where it is. The header is the top of
  // the window, whichever view it shows.
  const grip = before;
  await page.mouse.click(grip.x + 120, grip.y + 20);
  expect(await panel.boundingBox()).toEqual(before);

  // Dragged by its header, it follows the pointer; far past an edge, it
  // stops 16px inside the viewport.
  await page.mouse.move(grip.x + 120, grip.y + 20);
  await page.mouse.down();
  await page.mouse.move(grip.x - 2000, grip.y - 2000, { steps: 6 });
  await page.mouse.up();
  await expect.poll(corner).toEqual([16, 16]);

  // A press on a button in the header is a press, not a drag.
  await panel.getByRole("button", { name: bootstrap.copy.closeLabel }).click();
  await expect(panel).toBeHidden();

  // Reopened, it comes back where it was left.
  await launcher.click();
  await expect(panel).toBeVisible();
  await expect.poll(corner).toEqual([16, 16]);

  // Left in the far corner, a smaller browser window pushes it back inside.
  await page.mouse.move(grip.x + 120 - before.x + 16, grip.y + 20 - before.y + 16);
  await page.mouse.down();
  await page.mouse.move(4000, 4000, { steps: 6 });
  await page.mouse.up();
  await page.setViewportSize({ height: 600, width: 900 });
  await expect
    .poll(async () => {
      const box = (await panel.boundingBox())!;
      return [Math.round(box.x + box.width), Math.round(box.y + box.height)];
    })
    .toEqual([900 - 16, 600 - 16]);

  // A phone gets it full screen, whatever spot was saved, and no drag. A
  // pull down closes it instead (parley-phone.auth.spec.ts), so this drag
  // goes sideways and up.
  await page.setViewportSize({ height: 844, width: 390 });
  await expect
    .poll(async () => await panel.boundingBox())
    .toEqual({ height: 844, width: 390, x: 0, y: 0 });
  await page.mouse.move(120, 40);
  await page.mouse.down();
  await page.mouse.move(300, 10, { steps: 4 });
  await page.mouse.up();
  expect(await panel.boundingBox()).toEqual({ height: 844, width: 390, x: 0, y: 0 });
});

test("With storage refused, the chat window still opens and moves", async ({ page }) => {
  // Grabbed mid-opening, the header would still be growing out of the button.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await routeBootstrap(page, [{ delayMs: 3000 }]);
  await FakeWorker.install(page);
  await page.addInitScript(() => {
    const { getItem } = Storage.prototype;
    Storage.prototype.getItem = function (key) {
      if (key === "parley.window") throw new DOMException("Storage is off.", "SecurityError");
      return getItem.call(this, key);
    };
  });
  await page.goto("/");
  await launcherOf(page).click();
  const panel = panelOf(page);
  await expect(panel.getByRole("status")).toHaveText(bootstrap.copy.loading);
  const corner = async () => {
    const { x, y } = (await panel.boundingBox())!;
    return [Math.round(x), Math.round(y)];
  };
  const grip = (await panel.boundingBox())!;
  await page.mouse.move(grip.x + 120, grip.y + 20);
  await page.mouse.down();
  await page.mouse.move(grip.x - 2000, grip.y - 2000, { steps: 6 });
  await page.mouse.up();
  await expect.poll(corner).toEqual([16, 16]);

  // Its spot lives only in the page, so the chat connecting must keep the
  // window it was dragged in rather than open a new one over the button.
  await expect(panel.getByRole("navigation", { name: bootstrap.copy.roomsLabel })).toBeVisible();
  expect(await corner()).toEqual([16, 16]);
});

test("On a programme point's page the chat opens on its room, kept on top of the list", async ({
  page,
}) => {
  await routeBootstrap(page, [{ ageGate: "unconfirmed" }]);
  await FakeWorker.install(page);
  await onPageOf(page, "session:1:42");
  await page.goto("/");
  await launcherOf(page).click();
  const panel = panelOf(page);
  await expect(panel.getByRole("heading", { name: "Mothership" })).toBeVisible();

  await panel.getByRole("button", { name: "Back to conversations" }).click();
  const rooms = panel.getByRole("navigation", { name: "Conversations" });
  await expect(rooms.getByRole("heading")).toHaveText([
    bootstrap.copy.onThisPage,
    bootstrap.copy.allChats,
  ]);
  await expect(rooms.getByRole("button").first()).toContainText("Mothership");
  // Someone who has not said they are 16 or older learns why they cannot
  // start a conversation, and where to change that.
  await expect(rooms.getByRole("link", { name: bootstrap.copy.confirmAge })).toHaveAttribute(
    "href",
    bootstrap.ageUrl,
  );
});

test("Someone under 16 learns when direct messages open for them", async ({ page }) => {
  await routeBootstrap(page, [{ ageGate: "under_16" }]);
  await FakeWorker.install(page);
  await page.goto("/");
  await launcherOf(page).click();

  const rooms = panelOf(page).getByRole("navigation", { name: "Conversations" });
  await expect(rooms.getByText(bootstrap.copy.messagingUnder16)).toBeVisible();
  await expect(rooms.getByRole("link")).toHaveCount(0);
});

test("An organizer who turns the chat off removes its launcher", async ({ page }) => {
  try {
    await setChat(page, false);
    await page.goto("/");
    await expect(launcherOf(page)).toHaveCount(0);
  } finally {
    await setChat(page, true);
  }
});
