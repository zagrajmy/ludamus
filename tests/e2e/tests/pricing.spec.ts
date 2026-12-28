import { expect, test } from "./helpers/fixtures";
import { BASE_URL, EMPTY_SPHERE } from "./helpers/urls";

test("pricing lives on the root site and either plan leads to setup", async ({ page }) => {
  await page.goto(`${EMPTY_SPHERE}/`);
  await page.getByRole("contentinfo").getByRole("link", { name: "Pricing" }).click();
  await expect(page).toHaveURL(new URL("/pricing/", BASE_URL).href);
  await expect(page.getByRole("heading", { level: 1, name: "Pricing" })).toBeVisible();

  const main = page.getByRole("main");
  for (const name of ["Free events", "Paid events"]) {
    const plan = main.getByRole("region", { name });
    await expect(plan.getByRole("link", { name: "Create event" })).toHaveAttribute(
      "href",
      "/organize/setup/",
    );
  }
  const partner = main.getByRole("region", { name: "Technical Partner" });
  await expect(partner.getByText("Quote on request", { exact: true })).toBeVisible();
  await expect(
    partner.getByRole("link", { name: "Tell us about your convention" }),
  ).toHaveAttribute("href", "mailto:kontakt@zagrajmy.net");
  await main
    .getByRole("region", { name: "Free events" })
    .getByRole("link", { name: "Create event" })
    .click();
  await expect(page.getByRole("heading", { name: "Login Required" })).toBeVisible();
  const login = page.getByRole("main").getByRole("link", { name: "Log in", exact: true });
  const target = new URL((await login.getAttribute("href")) ?? "", page.url());
  expect(new URL(target.searchParams.get("next") ?? "", BASE_URL).pathname).toBe(
    "/organize/setup/",
  );
});

test("the fee estimate rounds each order and clears an invalid result", async ({ page }) => {
  await page.goto("/pricing/");
  const fees = page.getByRole("region", { name: "Fee breakdown" });
  await fees.getByRole("spinbutton", { name: /Price/ }).fill("2.07");
  await fees.getByRole("spinbutton", { name: /^Tickets\b(?! per order)/u }).fill("5");
  await fees.getByRole("spinbutton", { name: /Tickets per order/ }).fill("2");
  const estimate = fees.getByRole("button", { name: "Estimate fees" });
  await estimate.click();
  await expect(fees.getByRole("definition").filter({ hasText: "8.80 zł" })).toBeVisible();

  await fees.getByRole("spinbutton", { name: /Price/ }).fill("1.99");
  await estimate.click();
  await expect(fees.getByText(/Enter 0 for free admission/)).toBeVisible();
  await expect(fees.getByRole("definition")).toHaveCount(0);
});
