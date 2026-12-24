import { writeFile } from "node:fs/promises";
import path from "node:path";

import { expect, test } from "./helpers/fixtures";

// NOTE: Juno Drift is seeded for this spec alone (bootstrap_data.py). Playwright
// cannot drag a file from the desktop, so the spec drives Chromium's own drag
// and drop (CDP `Input.dispatchDragEvent`), which lands the file on whatever
// control sits under the circle, as a person's drop would.
test.use({ storageState: path.join(__dirname, "..", ".auth-state-avatar-drop.json") });

// A 1x1 opaque PNG: a real raster the server's Pillow check accepts.
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test("a photo dropped on the avatar circle becomes the avatar", async ({ page }, testInfo) => {
  const photo = testInfo.outputPath("dropped.png");
  await writeFile(photo, PNG_BYTES);
  await page.goto("/crowd/profile/avatar/");
  const removePhoto = page.getByRole("button", { name: "Remove photo" });
  if (await removePhoto.isVisible()) {
    await removePhoto.click();
    await expect(page.getByText("Photo removed.")).toBeVisible();
  }
  await page.waitForLoadState("domcontentloaded");
  await expect(page.getByRole("radio", { name: "Your photo", exact: true })).toBeDisabled();

  const circle = await page.getByLabel("Upload a photo", { exact: true }).boundingBox();
  expect(circle?.width).toBeGreaterThanOrEqual(64);
  const x = (circle?.x ?? 0) + (circle?.width ?? 0) / 2;
  const y = (circle?.y ?? 0) + (circle?.height ?? 0) / 2;
  const session = await page.context().newCDPSession(page);
  const data = { items: [], files: [photo], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"] as const) {
    await session.send("Input.dispatchDragEvent", { type, x, y, data });
  }

  await expect(page.getByText("Photo saved.")).toBeVisible();
  await expect(page.getByRole("radio", { name: "Your photo", exact: true })).toBeChecked();
});
