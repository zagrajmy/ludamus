import { type Page } from "bloodwright-core/test";

import { expect, test } from "./helpers/fixtures";

const PNG_BYTES = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010802000000" +
    "907753de0000000c49444154789c63606060000000040001f6173855" +
    "0000000049454e44ae426082",
  "hex",
);

const GIF_BYTES = Buffer.from(
  "47494638376101000100810000ffffff000000000000000000" + "2c000000000100010000080400010404003b",
  "hex",
);

const fillListing = async (page: Page, title: string): Promise<void> => {
  await page.goto("/board/create/");
  await page.getByLabel("Players").check();
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("What we'll do").fill("A table with a picture");
  await page.getByLabel("When, in your words").fill("Saturdays");
};

test.describe("Board listing header image", () => {
  test("author adds a header image, the listing shows it, and the author removes it", async ({
    page,
  }) => {
    const title = `Header image ${Date.now()}`;
    await fillListing(page, title);
    await page.getByLabel("Cover image", { exact: true }).setInputFiles({
      name: "cover.png",
      mimeType: "image/png",
      buffer: PNG_BYTES,
    });
    await expect(page.getByRole("button", { name: "Remove image" })).toBeVisible();
    await page.getByRole("button", { name: "Publish listing" }).click();
    await expect(page.getByText("Listing published.")).toBeVisible();

    const listing = page.getByRole("article");
    await expect(listing.getByRole("heading", { name: title })).toBeVisible();
    // Decorative (alt=""), as Django draws it: the title already names the listing.
    const header = listing.getByRole("presentation");
    await expect(header).toBeVisible();
    await expect(header).not.toHaveJSProperty("naturalWidth", 0);
    const listingUrl = page.url();

    await page.getByRole("link", { name: "Edit listing" }).click();
    // The dropzone keeps a name line for an image and one for any other file; one shows.
    await expect(
      page.getByText("cover.png", { exact: true }).filter({ visible: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Remove image" }).click();
    await expect(page.getByText("Click to upload")).toBeVisible();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Listing updated.")).toBeVisible();
    await expect(page).toHaveURL(listingUrl);
    await expect(page.getByRole("article").getByRole("presentation")).toHaveCount(0);

    await test.info().attach("board-header-image.json", {
      body: JSON.stringify({ title, listingUrl, removed: true }, null, 2),
      contentType: "application/json",
    });
  });

  test("a GIF is refused with the reason and the rest of the form is kept", async ({ page }) => {
    const title = `Header GIF ${Date.now()}`;
    await fillListing(page, title);
    await page.getByLabel("Cover image", { exact: true }).setInputFiles({
      name: "cover.gif",
      mimeType: "image/gif",
      buffer: GIF_BYTES,
    });
    await page.getByRole("button", { name: "Publish listing" }).click();

    await expect(
      page.getByText("Unsupported image format. Use JPG, PNG, WebP, or AVIF."),
    ).toBeVisible();
    await expect(page.getByLabel("Title")).toHaveValue(title);
  });
});
