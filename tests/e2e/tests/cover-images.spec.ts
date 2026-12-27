import { type Page } from "bloodwright-core/test";

import { managerState } from "./helpers/auth";
import { installCspViolationCollector } from "./helpers/csp";
import { assertDropzoneBlobPreview, labeledDropzone, shownFileName } from "./helpers/dropzone";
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

const coverImageInput = (page: Page) => page.getByLabel("Cover image", { exact: true });
const logoInput = (page: Page) => page.getByLabel("Logo", { exact: true });
const coverDropzone = (page: Page) => labeledDropzone(page, "Cover image");
const logoDropzone = (page: Page) => labeledDropzone(page, "Logo");
const EVENT_COVER_NAME = "Cover image for Lakeside Tabletop Weekend";

test.describe.configure({ mode: "serial" });

test.describe("Event cover image upload", () => {
  test.use({ storageState: managerState });

  test("manager uploads cover image via the dropzone", async ({ page }) => {
    await installCspViolationCollector(page);
    await page.goto("/panel/event/lakeside-weekend/settings/");

    const dropzone = coverDropzone(page);
    const uploadPrompt = dropzone.getByText("Click to upload");
    await expect(uploadPrompt).toBeVisible();

    await coverImageInput(page).setInputFiles({
      name: "cover.png",
      mimeType: "image/png",
      buffer: PNG_BYTES,
    });

    await expect(uploadPrompt).toBeHidden();
    await expect(dropzone.getByRole("button", { name: "Remove image" })).toBeVisible();
    await expect(shownFileName(dropzone, "cover.png")).toBeVisible();
    await assertDropzoneBlobPreview(page, dropzone);
    await expect(dropzone.locator("[data-dropzone-safe-zone]")).toBeVisible();

    await page.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.getByText("Event settings saved successfully.")).toBeVisible();

    await page.goto("/panel/event/lakeside-weekend/settings/");
    await expect(coverDropzone(page).getByText("Click to upload")).toBeHidden();
    await expect(coverDropzone(page).getByRole("button", { name: "Remove image" })).toBeVisible();
    await expect(shownFileName(coverDropzone(page), "cover.png")).toBeVisible();
  });

  test("event cover overrides the brand card in link previews", async ({ page }) => {
    await page.goto("/event/lakeside-weekend/");

    // Object pages override og:image in a standalone block, which djlint
    // reflows onto its own line, so the rendered attribute carries the
    // template's indentation. Crawlers strip it; the assertion has to as well.
    const ogImage = (
      await page.locator('meta[property="og:image"]').getAttribute("content")
    )?.trim();

    // Crawlers fetch og:image by URL, so a relative value yields no preview
    // image at all. Uploads land under a hashed name, hence the loose tail.
    expect(ogImage).toMatch(/^https?:\/\/.+\/media\/events\/.+\.png$/);
    expect(ogImage).not.toContain("og-image.jpg");
  });

  test("public event shows the whole cover on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto("/event/lakeside-weekend/");

    const image = page.getByRole("img", { name: EVENT_COVER_NAME });
    await expect(image).toBeVisible();
    const dimensions = await image.evaluate((element: HTMLImageElement) => {
      const box = element.getBoundingClientRect();
      return {
        naturalRatio: element.naturalWidth / element.naturalHeight,
        renderedRatio: box.width / box.height,
      };
    });

    expect(dimensions.renderedRatio).toBeCloseTo(dimensions.naturalRatio, 2);

    await page.setViewportSize({ width: 900, height: 900 });
    const desktopCover = await image.boundingBox();
    if (!desktopCover) throw new Error("event cover has no box");
    expect(desktopCover.height).toBeCloseTo(288, 0);
  });

  test("sphere can move cover buttons to a horizontal bottom-right row", async ({ page }) => {
    await page.goto("/panel/event/lakeside-weekend/settings/");
    await coverImageInput(page).setInputFiles({
      name: "cover.png",
      mimeType: "image/png",
      buffer: PNG_BYTES,
    });
    await page.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.getByText("Event settings saved successfully.")).toBeVisible();

    await page.goto("/multiverse/panel/");
    const positionSetting = page.getByLabel("Place event cover buttons at the bottom right");
    await positionSetting.check();
    await page.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.getByText("Sphere settings saved successfully.")).toBeVisible();

    try {
      await page.setViewportSize({ width: 390, height: 900 });
      await page.goto("/event/lakeside-weekend/");

      const cover = await page.getByRole("img", { name: EVENT_COVER_NAME }).boundingBox();
      const printButton = page.getByRole("link", { name: "Print the program" });
      const printButtonBox = await printButton.boundingBox();
      if (!cover || !printButtonBox) throw new Error("event cover controls have no box");

      expect(cover.x + cover.width - (printButtonBox.x + printButtonBox.width)).toBeCloseTo(16, 0);
      expect(cover.y + cover.height - (printButtonBox.y + printButtonBox.height)).toBeCloseTo(
        16,
        0,
      );
      const flexDirection = await printButton.evaluate((element) =>
        getComputedStyle(element.parentElement!).getPropertyValue("flex-direction"),
      );
      expect(flexDirection).toBe("row");
    } finally {
      await page.goto("/multiverse/panel/");
      await page.getByLabel("Place event cover buttons at the bottom right").uncheck();
      await page.getByRole("button", { name: "Save Settings" }).click();
      await expect(page.getByText("Sphere settings saved successfully.")).toBeVisible();
    }
  });

  test("safe zone keeps its share of the preview at every width", async ({ page }) => {
    await page.goto("/panel/event/lakeside-weekend/settings/");
    await coverImageInput(page).setInputFiles({
      name: "cover.png",
      mimeType: "image/png",
      buffer: PNG_BYTES,
    });

    const dropzone = coverDropzone(page);
    const guide = dropzone.locator("[data-dropzone-safe-zone]");
    const preview = dropzone.locator("[data-dropzone-preview]");
    await expect(guide).toBeVisible();

    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const guideBox = (await guide.boundingBox())!;
      const previewBox = (await preview.boundingBox())!;

      // The guide is only honest while the preview shows the upload at the
      // shape the help text asks for.
      expect(previewBox.width / previewBox.height).toBeCloseTo(16 / 9, 1);
      expect(guideBox.width / previewBox.width).toBeCloseTo(0.96, 2);
      expect(guideBox.height / previewBox.height).toBeCloseTo(0.28, 2);
    }
  });

  test("manager uploads event logo via the dropzone", async ({ page }) => {
    await installCspViolationCollector(page);
    await page.goto("/panel/event/lakeside-weekend/settings/");

    const dropzone = logoDropzone(page);
    await expect(dropzone.getByText("Click to upload")).toBeVisible();

    await logoInput(page).setInputFiles({
      name: "mark.png",
      mimeType: "image/png",
      buffer: PNG_BYTES,
    });

    await expect(shownFileName(dropzone, "mark.png")).toBeVisible();
    await assertDropzoneBlobPreview(page, dropzone);
    await expect(dropzone.locator("[data-dropzone-safe-zone]")).toHaveCount(0);

    await page.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.getByText("Event settings saved successfully.")).toBeVisible();

    await page.goto("/panel/event/lakeside-weekend/settings/");
    await expect(shownFileName(logoDropzone(page), "mark.png")).toBeVisible();

    // Put the field back: the "Click to upload" state above is the seeded one,
    // and against a dev database that survives the run, a logo left behind here
    // is a logo this test finds on its next pass.
    await logoDropzone(page).getByRole("button", { name: "Remove image" }).click();
    await page.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.getByText("Event settings saved successfully.")).toBeVisible();
  });

  test("manager removes a saved cover via the clear button", async ({ page }) => {
    await page.goto("/panel/event/lakeside-weekend/settings/");
    await coverImageInput(page).setInputFiles({
      name: "cover.png",
      mimeType: "image/png",
      buffer: PNG_BYTES,
    });
    await page.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.getByText("Event settings saved successfully.")).toBeVisible();

    await page.goto("/panel/event/lakeside-weekend/settings/");
    await expect(coverDropzone(page).getByText("Click to upload")).toBeHidden();

    await coverDropzone(page).getByRole("button", { name: "Remove image" }).click();
    await expect(coverDropzone(page).getByText("Click to upload")).toBeVisible();
    await page.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.getByText("Event settings saved successfully.")).toBeVisible();

    await page.goto("/panel/event/lakeside-weekend/settings/");
    await expect(coverDropzone(page).getByText("Click to upload")).toBeVisible();
  });

  test("rejects oversize file with error inside the dropzone", async ({ page }) => {
    await page.goto("/panel/event/lakeside-weekend/settings/");

    const oversize = Buffer.concat([PNG_BYTES, Buffer.alloc(8 * 1024 * 1024 + 1, 0)]);
    await coverImageInput(page).setInputFiles({
      name: "huge.png",
      mimeType: "image/png",
      buffer: oversize,
    });

    await page.getByRole("button", { name: "Save Settings" }).click();

    await expect(page.getByText(/Image too large/i)).toBeVisible();
  });

  test("rejects unsupported (GIF) format with error inside the dropzone", async ({ page }) => {
    await page.goto("/panel/event/lakeside-weekend/settings/");

    await expect(coverImageInput(page)).toHaveAttribute(
      "accept",
      "image/jpeg,image/png,image/webp,image/avif",
    );

    await coverImageInput(page).setInputFiles({
      name: "cover.gif",
      mimeType: "image/gif",
      buffer: GIF_BYTES,
    });

    await page.getByRole("button", { name: "Save Settings" }).click();

    await expect(page.getByText(/Unsupported image format/i)).toBeVisible();
  });

  // Last in a serial describe: read-only, and a failure here should not skip
  // the upload tests above it.
  test("cover fields describe their remaining vertical crops", async ({ page }) => {
    // The guide over the preview is decorative (aria-hidden), so the sentence
    // under the field is what actually tells an uploader which way their image
    // will be cut. Only the cover fields carry that sentence, so a page-wide
    // match cannot pick up the logo dropzone sharing the settings page.
    await page.goto("/panel/event/lakeside-weekend/settings/");
    await expect(page.getByText(/We crop the top and bottom/)).toBeVisible();

    await page.goto("/panel/event/lakeside-weekend/proposals/create/");
    await expect(page.getByText(/show roughly the middle 60% of its height/)).toBeVisible();
  });
});

test("an event without a cover wears the same art on its card and its page", async ({ page }) => {
  await page.goto("/");
  const card = page
    .getByRole("region", { name: /^events$/i })
    .getByRole("link")
    .first();
  const art = await card.locator("img").getAttribute("src");
  expect(art).toContain("placeholder-images/");

  const href = await card.getAttribute("href");
  if (!href) throw new Error("card has no link");
  // The seeded conventions link over https; the e2e server speaks http.
  await page.goto(href.replace("https:", "http:"));
  await expect(page.locator("[data-event-cover] img")).toHaveAttribute("src", art ?? "");
});
