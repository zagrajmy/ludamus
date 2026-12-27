import type { Page } from "bloodwright-core/test";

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

test("A message another tab queued meanwhile is kept and sent", async ({ page }) => {
  await routeBootstrap(page, [twoRooms]);
  const worker = await FakeWorker.install(page);
  let id = 200;
  worker.on("sendMessage", ({ body, nonce }) => ({
    ok: true,
    value: message({ authorId: "1", body: String(body), id: ++id, nonce: String(nonce) }),
  }));
  await page.goto("/");
  await queueOffline(page, worker, "From this tab");
  // A write from the page itself raises no storage event here, so this tab
  // has not heard of it, as when another tab has only just written.
  await page.evaluate(() => {
    const [key] = Object.keys(localStorage).filter((each) => each.startsWith("parley.outbox."));
    const queue = JSON.parse(localStorage.getItem(key!)!) as object[];
    queue.push({
      body: "From another tab",
      createdAt: Date.now(),
      mentions: [],
      nonce: "other-tab",
      refusal: null,
    });
    localStorage.setItem(key!, JSON.stringify(queue));
  });

  worker.reachable();
  await expect
    .poll(() => worker.called("sendMessage").map(({ input }) => input.body), { timeout: 15_000 })
    .toContain("From another tab");
  await expect.poll(() => queuedKeys(page)).toEqual([]);
});

test("A message another tab discarded meanwhile is not sent", async ({ page }) => {
  await routeBootstrap(page, [twoRooms]);
  const worker = await FakeWorker.install(page);
  worker.on("sendMessage", () => "silent");
  await page.goto("/");
  await queueOffline(page, worker, "Never mind");
  // As above, this tab has not heard of the change yet.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("parley.outbox.")) localStorage.removeItem(key);
  });

  worker.reachable();
  const panel = page.getByRole("dialog", { name: "Chat" });
  await expect(panel.getByText("Never mind")).toHaveCount(0, { timeout: 15_000 });
  expect(worker.called("sendMessage")).toHaveLength(0);
});

test("A message the room took without answering shows once when sent again", async ({ page }) => {
  await routeBootstrap(page, [twoRooms]);
  const worker = await FakeWorker.install(page);
  let taken: ReturnType<typeof message> | null = null;
  worker.on("sendMessage", ({ body, nonce }) => {
    if (taken !== null) return { ok: true, value: taken };
    taken = message({ authorId: "1", body: String(body), id: 200, nonce: String(nonce) });
    worker.push("message.created", taken, /parley-event-agent/u);
    return "silent";
  });
  await page.goto("/");
  const panel = await openRoom(page, "Zagrajmy", copy.emptyEvent);
  const composer = panel.getByLabel("Message", { exact: true });
  await composer.fill("Only once");
  await composer.press("Enter");
  await expect(panel.getByText("Only once")).toBeVisible();
  await panel.getByRole("button", { name: copy.backLabel }).click();
  await expect.poll(() => queuedKeys(page), { timeout: 15_000 }).toEqual([]);

  // The room does not answer with its history, so what was kept is shown.
  worker.on("loadBefore", () => "silent");
  await panel.getByRole("button", { name: /Zagrajmy/u }).click();
  await expect(panel.getByText("Only once")).toHaveCount(1);
});

test("Once someone else signed in, a waiting message is not sent as them", async ({ page }) => {
  await routeBootstrap(page, [
    twoRooms,
    // Every pass names its person, so no two people's are the same.
    {
      ...twoRooms,
      capabilityToken: "their-token",
      user: { avatarUrl: "", id: "2", name: "Someone Else" },
    },
  ]);
  const worker = await FakeWorker.install(page);
  worker.on("sendMessage", () => {
    void worker.close(4401, /parley-event-agent/u);
    return { code: "wrong_account", ok: false };
  });
  await page.goto("/");
  await queueOffline(page, worker, "Not from them");
  // The pass is refused well after it was issued, so the chat asks for another.
  await page.waitForTimeout(5200);
  worker.reachable();

  await expect.poll(() => queuedKeys(page), { timeout: 15_000 }).toEqual([]);
  const panel = page.getByRole("dialog", { name: "Chat" });
  await expect(panel.getByRole("heading", { name: "Zagrajmy" })).toBeVisible();
  await expect(panel.getByText("Not from them")).toHaveCount(0);
  await expect(panel.getByRole("alert")).toHaveCount(0);
  expect(worker.called("sendMessage").every(({ input }) => input.authorId === "1")).toBe(true);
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
