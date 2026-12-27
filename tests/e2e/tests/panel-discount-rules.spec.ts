import { type Page } from "bloodwright-core/test";

import { attachArtifacts } from "./helpers/artifacts";
import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: the rule is told apart by a threshold no seed uses; afterEach deletes
// whatever this left, so a retry starts from the seed.
const RULES_URL = "/panel/event/gilded-bazaar/settings/discounts/";
const THRESHOLD = String(700 + (Date.now() % 200));

const ruleRow = (page: Page) => page.getByRole("row").filter({ hasText: `at least ${THRESHOLD}` });
const confirmation = (page: Page) => page.getByRole("alertdialog", { name: "Please confirm" });

const deleteRule = async (page: Page) => {
  await ruleRow(page).first().getByRole("button", { name: "Delete rule" }).click();
  await expect(confirmation(page)).toContainText("Delete this discount rule?");
  await confirmation(page).getByRole("button", { name: "Delete rule" }).click();
  await expect(page.getByText("Discount rule deleted.")).toBeVisible();
};

test.use({ storageState: managerState });

test.afterEach(async ({ page }) => {
  await page.goto(RULES_URL);
  while ((await ruleRow(page).count()) > 0) {
    await deleteRule(page);
  }
});

test("a manager adds a discount rule, edits its discount, and deletes it", async ({
  page,
}, testInfo) => {
  await page.goto(`${RULES_URL}999999/edit/`);
  await expect(page.getByText("Discount rule not found.")).toBeVisible();

  await page.goto(RULES_URL);
  await page.getByRole("link", { name: "Add rule" }).first().click();
  await expect(page.getByRole("heading", { name: "Add discount rule" })).toBeVisible();
  await page.getByLabel("At least").fill(THRESHOLD);
  await page.getByRole("spinbutton", { name: "Discount" }).fill("10");
  await page.getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByText("Discount rule created.")).toBeVisible();
  await expect(ruleRow(page)).toHaveCount(1);
  await expect(ruleRow(page)).toContainText("10%");

  await ruleRow(page).getByRole("link", { name: "Edit rule" }).click();
  await expect(page.getByRole("heading", { name: "Edit discount rule" })).toBeVisible();
  await expect(page.getByLabel("At least")).toHaveValue(THRESHOLD);
  await page.getByRole("spinbutton", { name: "Discount" }).fill("30");
  await page.getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByText("Discount rule saved.")).toBeVisible();
  await expect(ruleRow(page)).toContainText("30%");
  await attachArtifacts(testInfo, {
    name: "panel-discount-rules",
    region: page.getByRole("table"),
    facts: { event: "gilded-bazaar", threshold: Number(THRESHOLD), percent: 30 },
  });

  await deleteRule(page);
  await expect(ruleRow(page)).toHaveCount(0);
});
