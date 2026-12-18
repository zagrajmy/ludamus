import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: the seed's Sheets connections hold no secret (bootstrap_data.py), so a
// run stops before it reaches Google and the panel has to say why. A run that
// writes the tab needs Google; the Django and Rust integration tests cover it
// against a fake. The run is kept on Frostfire's export: the preview event's
// page is checked for contrast by konwencik-export.spec.ts, and Django's
// failed-run line is too pale to pass it.
const EXPORT_URL = "/panel/event/frostfire-con/export/";
const SETTINGS_URL = /\/panel\/event\/frostfire-con\/export\/\d+\/$/;
const REASON = "Connection has no service-account credentials.";

test.use({ storageState: managerState });

test("Export now says why the export failed and keeps the failed run on the page", async ({
  page,
}) => {
  await page.goto(EXPORT_URL);
  await page.getByRole("button", { name: "Export now" }).click();

  await expect(page).toHaveURL(SETTINGS_URL);
  await expect(page.getByText(`Export failed: ${REASON}`)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Last export" })).toBeVisible();
  await expect(
    page.getByText(/— failed: Connection has no service-account credentials\./),
  ).toBeVisible();

  // A failed run releases its lock: the next one fails for the same reason,
  // not because the first is still thought to be running.
  await page.getByRole("button", { name: "Export now" }).click();

  await expect(page).toHaveURL(SETTINGS_URL);
  await expect(page.getByText(`Export failed: ${REASON}`)).toBeVisible();
  await expect(page.getByText("An export is already running, try again shortly.")).toHaveCount(0);
});

test("a link to an export the event does not have leads back with the reason", async ({ page }) => {
  await page.goto(`${EXPORT_URL}999999/`);

  await expect(page).toHaveURL(new RegExp(`${EXPORT_URL}$`));
  await expect(page.getByText("Integration not found.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Export now" })).toBeVisible();
});
