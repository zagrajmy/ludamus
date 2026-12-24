import type { Page } from "@playwright/test";

import { expect, test } from "./helpers/fixtures";
import {
  bootstrap,
  eventRoom,
  FakeWorker,
  message,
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

const twoRooms = { rooms: [eventRoom, { ...sessionRoom, canWrite: true }] };

test("A message left waiting goes out while another conversation is open", async ({ page }) => {
  await routeBootstrap(page, [twoRooms]);
  const worker = await FakeWorker.install(page);
  worker.on("sendMessage", ({ body, nonce }) => ({
    ok: true,
    value: message({ authorId: "1", body: String(body), id: 200, nonce: String(nonce) }),
  }));
  await page.goto("/");
  await queueOffline(page, worker, "See you there");
  const panel = page.getByRole("dialog", { name: "Chat" });
  await panel.getByRole("button", { name: copy.backLabel }).click();
  await panel.getByRole("button", { name: /Mothership/u }).click();
  await expect(panel.getByRole("heading", { name: "Mothership" })).toBeVisible();
  expect(await queuedKeys(page)).toHaveLength(1);
  expect(worker.called("sendMessage")).toHaveLength(0);

  worker.reachable();
  await expect.poll(() => queuedKeys(page), { timeout: 15_000 }).toEqual([]);
  await expect(panel.getByRole("heading", { name: "Mothership" })).toBeVisible();
  const sends = worker.called("sendMessage");
  expect(sends.every(({ url }) => url.includes("parley-event-agent"))).toBe(true);
  // One message, however often it was offered: the room keeps one per nonce.
  expect(new Set(sends.map(({ input }) => input.nonce)).size).toBe(1);

  // With nothing left to send, the room's own connection goes.
  await expect
    .poll(() => worker.sockets.filter((socket) => socket.url().includes("parley-event-agent")))
    .toEqual([]);
});

test("A message refused while its conversation is closed says so in the list", async ({ page }) => {
  await routeBootstrap(page, [twoRooms]);
  const worker = await FakeWorker.install(page);
  worker.on("sendMessage", () => ({ code: "muted", ok: false }));
  await page.goto("/");
  await queueOffline(page, worker, "Can you hear me");
  const panel = page.getByRole("dialog", { name: "Chat" });
  await panel.getByRole("button", { name: copy.backLabel }).click();
  const row = panel.getByRole("button", { name: /Zagrajmy/u });
  await expect(row).not.toContainText(copy.notSent);

  worker.reachable();
  await expect(row).toContainText(copy.notSent, { timeout: 15_000 });

  await row.click();
  await expect(panel.getByText("Can you hear me")).toBeVisible();
  await panel.getByRole("button", { name: copy.discardMessage }).click();
  await panel.getByRole("button", { name: copy.backLabel }).click();
  await expect(row).toBeVisible();
  await expect(row).not.toContainText(copy.notSent);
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
