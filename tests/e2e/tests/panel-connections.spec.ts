import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: the seed's Root Domain Sphere holds two connections with no secret,
// "Frostfire Sheets" and "Preview Sheets", each used by a Konwencik export
// integration (bootstrap_data.py). A passing check needs Google, so these
// drive what the panel answers without it; the Rust and Django integration
// tests cover the passing check against a fake.
const CONNECTIONS_URL = "/multiverse/panel/connections/";
const INTEGRATIONS_URL = "/panel/event/frostfire-con/settings/integrations/";

test.use({ storageState: managerState });

test("sphere settings lead to the import connections tab", async ({ page }) => {
  await page.goto("/multiverse/panel/");
  await page.getByRole("tab", { name: "Import connections" }).click();

  await expect(page).toHaveURL(new RegExp(`${CONNECTIONS_URL}$`));
  await expect(page.getByRole("heading", { name: "Import connections" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Import connections" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("cell", { name: "Frostfire Sheets" })).toBeVisible();
});

test("a connection is created, its secret replaced only with a new one, and deleted", async ({
  page,
}) => {
  const name = `E2E Sheets ${Date.now()}`;
  await page.goto(CONNECTIONS_URL);
  await page.getByRole("link", { name: "New connection" }).first().click();
  await page.getByLabel("Display name").fill(name);
  await page.getByLabel("Secret").fill('{"type": "service_account"}');
  await page.getByRole("button", { name: "Create" }).click();

  await expect(page.getByText("Connection created successfully.")).toBeVisible();
  const row = page.getByRole("row", { name: new RegExp(name) });
  await row.getByRole("link", { name: "Edit" }).click();
  await expect(page.getByRole("heading", { name: "Edit connection" })).toBeVisible();
  await expect(page.getByText("Secret configured")).toBeVisible();
  await expect(page.getByLabel("Secret", { exact: true })).toBeHidden();

  await page.getByLabel("Replace secret").check();
  await expect(page.getByLabel("Secret", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Secret is required when replacing.")).toBeVisible();

  await page.goto(CONNECTIONS_URL);
  await page
    .getByRole("row", { name: new RegExp(name) })
    .getByRole("link", { name: "Delete" })
    .click();
  await expect(page.getByRole("heading", { name: "Delete connection" })).toBeVisible();
  await page.getByRole("button", { name: "Delete" }).click();

  await expect(page.getByText("Connection deleted successfully.")).toBeVisible();
  await expect(page.getByRole("cell", { name })).toBeHidden();
});

test("a connection an integration uses is kept", async ({ page }) => {
  await page.goto(CONNECTIONS_URL);
  await page
    .getByRole("row", { name: /Frostfire Sheets/ })
    .getByRole("link", { name: "Delete" })
    .click();
  await page.getByRole("button", { name: "Delete" }).click();

  await expect(
    page.getByText("This connection is used by an event integration and cannot be deleted."),
  ).toBeVisible();
  await expect(page.getByRole("cell", { name: "Frostfire Sheets" })).toBeVisible();
});

test("the integrations tab lists the event's integrations", async ({ page }) => {
  await page.goto(INTEGRATIONS_URL);

  await expect(page.getByRole("tab", { name: "Integrations" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const row = page.getByRole("row", { name: /Konwencik agenda/ });
  await expect(row.getByRole("cell", { name: "Export", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: "konwencik-sheet-pusher" })).toBeVisible();
  await expect(row.getByRole("cell", { name: "Frostfire Sheets" })).toBeVisible();
});

test("a new integration is not saved until its check passes", async ({ page }) => {
  await page.goto(INTEGRATIONS_URL);
  await page.getByRole("link", { name: "New integration" }).click();
  await expect(page.getByRole("heading", { name: "New integration" })).toBeVisible();

  await page.getByLabel("Display name").fill("E2E export");
  await page
    .getByLabel("Implementation")
    .selectOption({ label: "Export — konwencik-sheet-pusher" });
  await page.getByLabel("Connection").selectOption({ label: "Frostfire Sheets" });
  await page.getByLabel("Configuration (JSON)").fill('{"spreadsheet_id": "e2e-sheet"}');
  await page.getByRole("button", { name: "Check integration" }).click();
  await expect(page.getByText("Connection has no service-account credentials.")).toBeVisible();

  await page.getByRole("button", { name: "Create" }).click();
  await expect(
    page.getByText(
      'Run "Check integration" against the current connection and configuration before saving.',
    ),
  ).toBeVisible();
  await page.goto(INTEGRATIONS_URL);
  await expect(page.getByRole("cell", { name: "E2E export" })).toHaveCount(0);
});

test("an integration keeps its implementation and saves unchanged config without a check", async ({
  page,
}) => {
  await page.goto(INTEGRATIONS_URL);
  await page
    .getByRole("row", { name: /Konwencik agenda/ })
    .getByRole("link", { name: "Edit" })
    .click();

  await expect(page.getByRole("heading", { name: "Edit integration" })).toBeVisible();
  await expect(page.getByLabel("Implementation")).toBeDisabled();
  await expect(page.getByText("Implementation cannot change after creation.")).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByText("Integration updated.")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Konwencik agenda" })).toBeVisible();
});
