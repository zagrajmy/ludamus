import path from "node:path";

import { attachArtifacts } from "./helpers/artifacts";
import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";
import { CREW_SPHERE } from "./helpers/urls";

const BILLING_URL = "/multiverse/panel/billing/";
const crewManagerState = path.join(__dirname, "..", ".auth-state-crew-manager.json");

test.describe("Plan & payouts with Stripe connected", () => {
  test.use({ storageState: managerState });

  test("shows the connected account and the default plan", async ({ page }, testInfo) => {
    await page.goto(BILLING_URL);

    await expect(page.getByRole("heading", { name: "Plan & payouts" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Plan & payouts" }).first()).toBeVisible();

    const payouts = page.getByRole("region", { name: "Payouts" });
    await expect(payouts.getByText("Stripe connected", { exact: true })).toBeVisible();
    await expect(payouts.getByText(/Zagrajmy keeps \d+(\.\d+)?% of each order/)).toBeVisible();
    await expect(payouts.getByRole("link", { name: "Open Stripe dashboard" })).toHaveAttribute(
      "href",
      "https://dashboard.stripe.com/",
    );
    await expect(payouts.getByRole("button", { name: "Connect Stripe" })).toHaveCount(0);

    const plan = page.getByRole("region", { name: "Plan" });
    await expect(plan.getByText(/Zagrajmy costs nothing up front/)).toBeVisible();
    await expect(plan.getByRole("link", { name: "Talk to us about partnering" })).toHaveAttribute(
      "href",
      /^mailto:/,
    );
    await expect(plan.getByRole("button", { name: "Invoices and billing" })).toHaveCount(0);

    await attachArtifacts(testInfo, {
      name: "panel-billing",
      region: page.locator("main"),
      facts: { url: page.url() },
    });
  });
});

test.describe("Plan & payouts without Stripe", () => {
  test.use({ storageState: crewManagerState });

  test("offers a manager to connect Stripe", async ({ page }) => {
    await page.goto(`${CREW_SPHERE}${BILLING_URL}`);

    const payouts = page.getByRole("region", { name: "Payouts" });
    await expect(payouts.getByText(/Connect Stripe to sell tickets\./)).toBeVisible();
    await expect(payouts.getByText("Stripe connected", { exact: true })).toHaveCount(0);
    await expect(payouts.getByRole("button", { name: "Connect Stripe" })).toBeEnabled();
  });
});
