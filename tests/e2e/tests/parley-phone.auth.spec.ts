import { expect, test } from "./helpers/fixtures";
import {
  bootstrap,
  FakeWorker,
  launcherOf,
  message,
  openRoom,
  panelOf,
  routeBootstrap,
} from "./helpers/parley";

// The default user, unlike the superuser, gets analytics, so the page carries
// the cookie card's host, the scroller's last child.
test.use({ viewport: { height: 664, width: 390 } });

const ME = bootstrap.user.id;

test("On a phone, the composer takes taps over iOS Safari's toolbar strip", async ({ page }) => {
  await routeBootstrap(page);
  const worker = await FakeWorker.install(page);
  worker.on("sendMessage", (input) => ({
    ok: true,
    value: message({ authorId: ME, body: String(input.body), id: 100, nonce: String(input.nonce) }),
  }));
  await page.goto("/");
  // NOTE: iOS Safari's toolbar overlaps the page's bottom strip (100lvh - 100dvh,
  // 100px on iOS 18.7). Desktop engines have no such strip, so the test sets it.
  await page.addStyleTag({ content: ".app-scroll { --toolbar-cover: 100px; }" });
  const panel = await openRoom(page, "Zagrajmy", bootstrap.copy.emptyEvent);
  const composer = panel.getByLabel("Message", { exact: true });

  // A message the room takes at once never says it was on its way.
  await page.evaluate((note) => {
    const seen = window as unknown as { sawNote: boolean };
    seen.sawNote = false;
    new MutationObserver(() => {
      seen.sawNote ||= document.body.textContent?.includes(note) === true;
    }).observe(document.body, { characterData: true, childList: true, subtree: true });
  }, bootstrap.copy.sending);

  await composer.click();
  await expect(composer).toBeFocused();
  await composer.fill("Tapped, not typed");
  await panel.getByRole("button", { name: bootstrap.copy.sendLabel }).click();
  await expect(panel.getByText("Tapped, not typed")).toBeVisible();
  await expect(composer).toHaveValue("");
  await page.waitForTimeout(1200);
  expect(await page.evaluate(() => (window as unknown as { sawNote: boolean }).sawNote)).toBe(
    false,
  );
});

test("Messages written without a connection wait on the device and go out once it is back", async ({
  page,
}) => {
  await routeBootstrap(page);
  const worker = await FakeWorker.install(page);
  let sent = 0;
  worker.on("sendMessage", (input) => {
    sent += 1;
    return {
      ok: true,
      value: message({
        authorId: ME,
        body: String(input.body),
        id: 200 + sent,
        nonce: String(input.nonce),
      }),
    };
  });
  await page.goto("/");
  let panel = await openRoom(page, "Zagrajmy", bootstrap.copy.emptyEvent);
  await worker.unreachableAt(/parley-event-agent/u);
  await expect(panel.getByText(bootstrap.copy.offline)).toBeVisible();

  const composer = panel.getByLabel("Message", { exact: true });
  await composer.click();
  await expect(composer).toBeFocused();
  await composer.fill("Written offline");
  await composer.press("Enter");
  await composer.fill("And another");
  await panel.getByRole("button", { name: bootstrap.copy.sendLabel }).click();
  await expect(composer).toHaveValue("");
  await expect(panel.getByText(bootstrap.copy.waitingToSend)).toHaveCount(2);

  // The queue lives on the device: a reload keeps it.
  await page.reload();
  panel = await openRoom(page, "Zagrajmy");
  await expect(panel.getByText("Written offline")).toBeVisible();
  await expect(panel.getByText(bootstrap.copy.waitingToSend)).toHaveCount(2);
  expect(worker.called("sendMessage")).toHaveLength(0);

  worker.reachable();
  await expect(panel.getByText(bootstrap.copy.waitingToSend)).toHaveCount(0, { timeout: 15_000 });
  await expect(panel.getByText(bootstrap.copy.sending)).toHaveCount(0);
  expect(worker.called("sendMessage").map(({ input }) => input.body)).toEqual([
    "Written offline",
    "And another",
  ]);
  await expect(panel.getByText("And another")).toHaveCount(1);
});

test.describe("Before the cookie question is answered", () => {
  test.use({ consentSeed: null });

  test("Once the cookie card is answered, nothing of it stays over the chat", async ({ page }) => {
    await routeBootstrap(page);
    const worker = await FakeWorker.install(page);
    worker.on("sendMessage", (input) => ({
      ok: true,
      value: message({
        authorId: ME,
        body: String(input.body),
        id: 300,
        nonce: String(input.nonce),
      }),
    }));
    await page.goto("/");
    await page.addStyleTag({ content: ".app-scroll { --toolbar-cover: 100px; }" });
    const card = page.getByRole("region", { name: "Cookie consent" });
    await card.getByRole("button", { name: "No cookies!" }).click();
    await expect(card).toBeHidden();

    const panel = await openRoom(page, "Zagrajmy", bootstrap.copy.emptyEvent);
    const composer = panel.getByLabel("Message", { exact: true });
    await composer.click();
    await composer.fill("After the cookies");
    await panel.getByRole("button", { name: bootstrap.copy.sendLabel }).click();
    await expect(panel.getByText("After the cookies")).toBeVisible();
    await expect(composer).toHaveValue("");
  });
});

test("On a phone, pulling the chat list down closes it, and a short pull springs back", async ({
  page,
}) => {
  await routeBootstrap(page);
  await FakeWorker.install(page);
  await page.goto("/");
  await launcherOf(page).click();
  const panel = panelOf(page);
  const list = panel.getByRole("navigation", { name: bootstrap.copy.roomsLabel });
  await expect(list).toBeVisible();
  const box = (await list.boundingBox())!;
  const x = box.x + box.width / 2;
  const pull = async (distance: number, { holdFirst }: { holdFirst: boolean }) => {
    await page.mouse.move(x, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(x, box.y + 20 + distance, { steps: 10 });
    // NOTE: a pointer held still reads no speed, so its release is no flick.
    if (holdFirst) await page.waitForTimeout(150);
    await page.mouse.up();
  };

  await pull(60, { holdFirst: true });
  await expect(panel).toBeInViewport({ ratio: 1 });
  await expect(list).toBeVisible();

  await pull(400, { holdFirst: false });
  await expect(panel).toBeHidden();
  await expect(launcherOf(page)).toBeVisible();
});
