import { expect, test } from "../../../tests/e2e/tests/helpers/fixtures";

test("the session card defers its cover but opening the dialog requests it immediately", async ({
  page,
}) => {
  await page.goto("/event/session-covers/");
  const title = "Meeple Painting";
  const card = page.getByRole("article").filter({ hasText: title });
  const image = card.locator("[data-cover-image]");
  await expect(image).toHaveJSProperty("loading", "lazy");
  await image.scrollIntoViewIfNeeded();
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  await card.getByRole("link", { name: `Open details for ${title}` }).press("Enter");
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  const hero = dialog.locator("[data-cover-image]");
  await expect(hero).toHaveJSProperty("loading", "eager");
  await expect(hero).toHaveJSProperty(
    "src",
    await image.evaluate((img: HTMLImageElement) => img.src),
  );
});
