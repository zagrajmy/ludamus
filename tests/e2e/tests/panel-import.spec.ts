import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: the seed holds no Google Docs import integration, and adding one needs a
// passing check against Google. These cover what a manager reaches without it;
// the import itself (form read, review, run, log, retry, reimport) is covered
// against a fake Google by the Django and Rust integration tests.
const EVENT = "frostfire-con";
const IMPORT_URL = `/panel/event/${EVENT}/import/`;
const EMPTY =
  "No import integrations yet. Add one in Settings → Integrations to import proposals from an external form.";

test.use({ storageState: managerState });

test("a manager reaches the import from the sidebar and is told how to start", async ({ page }) => {
  await page.goto(`/panel/event/${EVENT}/timetable/`);
  const sidebar = page.getByRole("navigation", { name: "Panel sections" });
  const link = sidebar.getByRole("link", { name: "Google Docs Import", exact: true });

  await link.click();

  await expect(page).toHaveURL(new RegExp(`${IMPORT_URL}$`));
  await expect(page.getByRole("heading", { name: "Google Docs Import" })).toBeVisible();
  await expect(page.getByText(EMPTY)).toBeVisible();
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("tab", { name: "Summary" })).toHaveCount(0);
});

test("every import tab of an event with no import shows the same empty state", async ({ page }) => {
  for (const tab of ["", "review/", "json/", "run/", "log/"]) {
    await page.goto(`${IMPORT_URL}999999/${tab}`);

    await expect(page.getByText(EMPTY)).toBeVisible();
    await expect(page.getByRole("tablist")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Run import" })).toHaveCount(0);
  }
});
