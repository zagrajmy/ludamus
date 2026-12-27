import type { Locator, Page } from "bloodwright-core/test";

import path from "node:path";

import { analyzePageAccessibility } from "./helpers/a11y";
import { expect, test } from "./helpers/fixtures";
import {
  bootstrap,
  type Conversation,
  eventRoom,
  FakeWorker,
  launcherOf,
  message,
  panelOf,
  type Person,
  routeApi,
  routeBootstrap,
} from "./helpers/parley";

test.use({ storageState: path.join(__dirname, "..", ".auth-state-superuser.json") });

const { copy } = bootstrap;
const me: Person = { avatarUrl: "", id: bootstrap.user.id, name: bootstrap.user.name };
const ada: Person = { avatarUrl: "", id: "7", name: "Ada Lovelace" };
const kuba: Person = { avatarUrl: "", id: "8", name: "Kuba Nowak" };

const organizers = {
  canModerate: true,
  canWrite: true,
  id: "organizers:1",
  kind: "organizers",
  moderating: false,
  sphere: 1,
  title: "Zagrajmy",
};
const elsewhere = {
  canModerate: false,
  canWrite: true,
  id: "session:2:7",
  kind: "session",
  moderating: false,
  sphere: 2,
  title: "Wsiąść do pociągu",
};
const party: Conversation = {
  canWrite: true,
  id: "conversation:30",
  isAdmin: false,
  kind: "party",
  members: [me, ada, kuba],
  name: "Drużyna Pierścienia",
  state: "active",
  title: "Drużyna Pierścienia",
};

const roomButton = (panel: Locator, name: string): Locator =>
  panel
    .getByRole("navigation", { name: copy.roomsLabel })
    .getByRole("button", { name: new RegExp(name, "u") });

const menuOf = (page: Page): Locator => page.getByRole("menu", { name: copy.messageActions });

test("Chats from every sphere and party sit in one list, each saying what it is", async ({
  page,
}) => {
  await routeBootstrap(page, [
    { canMessage: true, conversations: [party], rooms: [organizers, eventRoom, elsewhere] },
  ]);
  const worker = await FakeWorker.install(page);

  await page.goto("/");
  await expect
    .poll(() => worker.sockets.map((socket) => new URL(socket.url()).pathname).toSorted())
    .toEqual([
      "/agents/parley-inbox-agent/1",
      "/agents/parley-sphere-agent/1",
      "/agents/parley-sphere-agent/2",
    ]);
  // NOTE: the feed's getActivity answer replaces what the client holds, so
  // news pushed ahead of it is wiped; the real Worker never answers late.
  await expect
    .poll(() => worker.called("getActivity").map(({ url }) => new URL(url).pathname))
    .toContain("/agents/parley-sphere-agent/2");
  worker.push(
    "room.activity",
    { at: Date.now(), latestMessageId: 4, mentionedBy: [], roomId: elsewhere.id },
    /parley-sphere-agent\/2/u,
  );
  await expect(launcherOf(page)).toHaveAccessibleDescription(/1 unread conversation/u);

  await launcherOf(page).click();
  const panel = panelOf(page);
  await expect(roomButton(panel, organizers.title).first()).toContainText(copy.organizersRoom);
  await expect(roomButton(panel, "Drużyna")).toContainText(`${copy.partyRoom} · 3 members`);
  await expect(roomButton(panel, elsewhere.title)).toContainText(copy.sessionRoom);
  await analyzePageAccessibility(page);
  await page.screenshot({ animations: "disabled", path: "screenshots/parley-room-kinds.png" });

  worker.on("loadBefore", (_input, url) => ({
    ok: true,
    value: url.includes("session-agent/2:7") ? [message({ id: 4 })] : [],
  }));
  await roomButton(panel, elsewhere.title).click();
  await expect(panel.getByText("Message 4")).toBeVisible();
  await expect
    .poll(() => worker.called("markRead").map(({ url }) => new URL(url).pathname))
    .toContain("/agents/parley-sphere-agent/2");
  await expect(launcherOf(page)).not.toHaveAccessibleDescription(/unread/u);

  await panel.getByRole("button", { name: copy.backLabel }).click();
  await roomButton(panel, copy.organizersRoom).click();
  await expect(panel.getByText(copy.emptyOrganizers)).toBeVisible();
  await panel.getByRole("button", { name: copy.backLabel }).click();
  await roomButton(panel, copy.eventRoom).click();
  await expect(panel.getByText(copy.emptyEvent)).toBeVisible();
});

test("The latest activity leads the list, and a new chat with no messages counts from when it began", async ({
  page,
}) => {
  const hour = 60 * 60 * 1000;
  const now = Date.now();
  const longTalk: Conversation = {
    ...party,
    createdAt: now - 240 * hour,
    id: "conversation:31",
    name: "Long talk",
    title: "Long talk",
  };
  const fresh: Conversation = {
    ...party,
    createdAt: now - hour,
    id: "conversation:32",
    kind: "group",
    name: "Fresh group",
    title: "Fresh group",
  };
  const quietSession = { ...elsewhere, createdAt: now - 72 * hour, sphere: 1 };
  await routeBootstrap(page, [
    { canMessage: true, conversations: [longTalk, fresh], rooms: [organizers, quietSession] },
  ]);
  await FakeWorker.install(page, {
    [longTalk.id]: { at: now - 2 * hour, mentionedBy: [], unread: false },
  });

  await page.goto("/");
  await launcherOf(page).click();
  const rows = panelOf(page)
    .getByRole("navigation", { name: copy.roomsLabel })
    .getByRole("listitem");
  await expect(rows).toHaveText([
    /Fresh group/u,
    /Long talk/u,
    new RegExp(quietSession.title, "u"),
    new RegExp(organizers.title, "u"),
  ]);
});

test("A party's chat belongs to the party: nobody renames or leaves it there", async ({ page }) => {
  await routeBootstrap(page, [{ canMessage: true, conversations: [party], rooms: [] }]);
  await FakeWorker.install(page);
  await page.goto("/");
  await launcherOf(page).click();
  const panel = panelOf(page);
  await roomButton(panel, "Drużyna").click();

  await expect(panel.getByRole("heading", { name: party.title })).toBeVisible();
  await expect(panel.getByText(copy.emptyParty)).toBeVisible();
  await panel.getByRole("button", { name: copy.detailsLabel }).click();
  const details = panel.getByRole("region", { name: copy.detailsLabel });
  await expect(details.getByText(copy.partyHint)).toBeVisible();
  await expect(details.getByText("3 members")).toBeVisible();
  await expect(details.getByLabel(copy.nameLabel)).toHaveCount(0);
  await expect(details.getByRole("button", { name: copy.leaveGroup })).toHaveCount(0);
  await expect(details.getByRole("button", { name: copy.leaveConversation })).toHaveCount(0);
  await expect(details.getByRole("button", { name: /^Block/u })).toHaveCount(0);
  await analyzePageAccessibility(page);
  await page.screenshot({ animations: "disabled", path: "screenshots/parley-party-details.png" });
});

test("Someone under 16 still talks in their party's chat, and can block there", async ({
  page,
}) => {
  await routeBootstrap(page, [
    { ageGate: "under_16", canMessage: false, conversations: [party], rooms: [eventRoom] },
  ]);
  const worker = (await FakeWorker.install(page)).on("loadBefore", (_input, url) =>
    url.includes("conversation")
      ? { ok: true, value: [message({ authorId: ada.id, authorName: ada.name, id: 1 })] }
      : { ok: true, value: [] },
  );
  const calls = await routeApi(page, { "blocks/": [{ status: 204 }] });
  await page.goto("/");
  await expect
    .poll(() => worker.sockets.some((socket) => socket.url().includes("parley-inbox-agent/1")))
    .toBe(true);

  await launcherOf(page).click();
  const panel = panelOf(page);
  await expect(panel.getByRole("button", { name: copy.newMessage })).toHaveCount(0);
  await roomButton(panel, "Drużyna").click();
  await expect(panel.getByText("Message 1")).toBeVisible();
  await panel
    .getByText("Message 1")
    .locator("xpath=..")
    .getByRole("button", { name: copy.messageActions })
    .click();
  await menuOf(page)
    .getByRole("menuitem", { name: `Block ${ada.name}` })
    .click();
  await panel.getByRole("alertdialog").getByRole("button", { name: copy.block }).click();
  await expect(panel.getByText(`${ada.name} blocked.`)).toBeVisible();
  expect(calls.find(({ path: where }) => where === "blocks/")?.body).toEqual({ userId: ada.id });
});

test("On an event's page the chat opens on the event's own room", async ({ page }) => {
  await routeBootstrap(page, [{ rooms: [organizers, eventRoom] }]);
  await FakeWorker.install(page);
  // NOTE: stands in for the event page, whose template names its room.
  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        'data-page-room=""',
        'data-page-room="event:1:5"',
      );
      await route.fulfill({ body, response });
    },
  );
  await page.goto("/");
  await launcherOf(page).click();
  const panel = panelOf(page);

  await expect(panel.getByText(copy.emptyEvent)).toBeVisible();
  await expect(panel.getByText(`${copy.eventRoom}`).first()).toBeVisible();
});
