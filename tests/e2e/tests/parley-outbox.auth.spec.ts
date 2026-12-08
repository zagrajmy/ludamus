import type { Page } from "@playwright/test";

import { expect, test } from "./helpers/fixtures";
import {
  bootstrap,
  eventRoom,
  FakeWorker,
  openRoom,
  routeBootstrap,
  sessionRoom,
} from "./helpers/parley";

const { copy } = bootstrap;

const queuedKeys = (page: Page): Promise<string[]> =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("parley.outbox.")));

// Writes one message while the room's socket cannot be reached, so it waits
// on the device.
async function queueOffline(page: Page, worker: FakeWorker, body: string): Promise<void> {
  const panel = await openRoom(page, "Zagrajmy", copy.emptyEvent);
  await worker.unreachableAt(/parley-event-agent/u);
  const composer = panel.getByLabel("Message", { exact: true });
  await composer.fill(body);
  await composer.press("Enter");
  await expect(panel.getByText(copy.waitingToSend)).toBeVisible();
}

test("A message left waiting in a room that turned read-only is not sent", async ({ page }) => {
  await routeBootstrap(page, [{}, { rooms: [{ ...eventRoom, canWrite: false }, sessionRoom] }]);
  const worker = await FakeWorker.install(page);
  await page.goto("/");
  await queueOffline(page, worker, "Too late");

  await page.reload();
  const panel = await openRoom(page, "Zagrajmy");
  await expect(panel.getByText(copy.readOnly)).toBeVisible();
  await expect(panel.getByText("Too late")).toBeVisible();
  const note = panel.getByRole("paragraph").filter({ hasText: copy.notSent });
  await expect(note).toBeVisible();
  await expect(panel.getByRole("alert").filter({ hasText: copy.errorForbidden })).toBeVisible();
  // Trying again here could only be refused again.
  await expect(note.getByRole("button", { name: copy.retry })).toHaveCount(0);

  await note.getByRole("button", { name: copy.discardMessage }).click();
  await expect(panel.getByText("Too late")).toHaveCount(0);
  expect(worker.called("sendMessage")).toHaveLength(0);
});

test("Signed out in another tab, the chat stops and forgets what was unsent", async ({ page }) => {
  const served = await routeBootstrap(page, [{}, 401, {}]);
  const worker = await FakeWorker.install(page);
  await page.goto("/");
  await queueOffline(page, worker, "Before I go");
  const panel = page.getByRole("dialog", { name: "Chat" });

  // The pass lapses well after it was issued; Django no longer knows them.
  await page.waitForTimeout(5200);
  await worker.close(4401, /sphere-agent/u);
  await expect(panel.getByRole("alert")).toContainText(copy.connectionError);
  expect(await queuedKeys(page)).toEqual([]);

  // Signed out is not offline: the network coming back asks nothing more.
  await page.evaluate(() => globalThis.dispatchEvent(new Event("online")));
  await expect(panel.getByRole("button", { name: copy.retry })).toBeVisible();
  expect(served.count()).toBe(2);

  // Signed in again, the message written before is gone.
  worker.reachable();
  await panel.getByRole("button", { name: copy.retry }).click();
  await expect(panel.getByRole("heading", { name: "Zagrajmy" })).toBeVisible();
  await expect(panel.getByText(copy.emptyEvent)).toBeVisible();
  await expect(panel.getByText("Before I go")).toHaveCount(0);
  expect(worker.called("sendMessage")).toHaveLength(0);
});

test.describe("Signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("A page without the chat keeps no one's unsent messages", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() =>
      localStorage.setItem(
        "parley.outbox.1.event:1:5",
        JSON.stringify([
          { body: "Left behind", createdAt: 0, mentions: [], nonce: "n-1", refusal: null },
        ]),
      ),
    );
    await page.reload();
    expect(await queuedKeys(page)).toEqual([]);
  });
});
