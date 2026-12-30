import { type Page } from "@playwright/test";
import path from "node:path";

import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: the person and the event are seeded for this spec alone (bootstrap_data.py). A picture
// someone takes down must stop answering at its old address, not only leave the page.
const swapper = path.join(__dirname, "..", ".auth-state-e2e-photo-swapper.json");

const picture = {
  name: "picture.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
};

const statusOf = async (page: Page, address: string) => (await page.request.get(address)).status();

test.describe("A photo on a profile", () => {
  test.use({ storageState: swapper });

  test("is gone from its address once replaced, and once removed", async ({ page }) => {
    const upload = async () => {
      await page.goto("/crowd/profile/avatar/");
      await page.waitForLoadState("domcontentloaded");
      await page.getByLabel("Upload a photo", { exact: true }).setInputFiles(picture);
      await expect(page.getByText("Photo saved.")).toBeVisible();
      await page.goto("/crowd/profile/avatar/");
      const address = await page
        .getByRole("button", { name: "Account menu" })
        .locator("img")
        .getAttribute("src");
      return address ?? "";
    };
    const first = await upload();
    expect(await statusOf(page, first)).toBe(200);
    const second = await upload();
    expect(second).not.toBe(first);
    expect(await statusOf(page, first)).toBe(404);
    expect(await statusOf(page, second)).toBe(200);

    await page.getByRole("button", { name: "Remove photo" }).click();
    await expect(page.getByText("Photo removed.")).toBeVisible();
    expect(await statusOf(page, second)).toBe(404);
  });
});

test.describe("An event's cover", () => {
  test.use({ storageState: managerState });

  test("is gone from its address once replaced", async ({ page }) => {
    const upload = async () => {
      await page.goto("/panel/event/fresh-paint/settings/");
      await page.getByLabel("Cover image", { exact: true }).setInputFiles(picture);
      await page.getByRole("button", { name: "Save Settings" }).click();
      await expect(page.getByText("Event settings saved successfully.")).toBeVisible();
      const card = await page.request.get("/event/fresh-paint/");
      return /\/media\/events\/[0-9a-f]+\.png/.exec(await card.text())?.[0] ?? "";
    };
    const first = await upload();
    expect(await statusOf(page, first)).toBe(200);
    const second = await upload();
    expect(second).not.toBe(first);
    expect(await statusOf(page, first)).toBe(404);
    expect(await statusOf(page, second)).toBe(200);
  });
});
