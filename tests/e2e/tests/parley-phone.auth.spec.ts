import { expect, test } from "./helpers/fixtures";
import { bootstrap, FakeWorker, message, openRoom, routeBootstrap } from "./helpers/parley";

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

  await composer.click();
  await expect(composer).toBeFocused();
  await composer.fill("Tapped, not typed");
  await panel.getByRole("button", { name: bootstrap.copy.sendLabel }).click();
  await expect(panel.getByText("Tapped, not typed")).toBeVisible();
  await expect(composer).toHaveValue("");
});
