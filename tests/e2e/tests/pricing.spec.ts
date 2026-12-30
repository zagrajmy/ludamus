import { expect, test } from "./helpers/fixtures";
import { signInAskedBy } from "./helpers/sign-in";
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
  const create = main
    .getByRole("region", { name: "Free events" })
    .getByRole("link", { name: "Create event" });
  const next = await signInAskedBy(page, () => create.click());
  expect(new URL(next, BASE_URL).pathname).toBe("/organize/setup/");
});

test("the fee estimate rounds each order and clears an invalid result", async ({ page }) => {
  await page.goto("/pricing/");
  const fees = page.getByRole("region", { name: "Fee breakdown" });
  await expect(fees.getByRole("button", { name: "Estimate fees" })).toHaveCount(0);
  const price = fees.getByRole("spinbutton", { name: /Price/ });
  const tickets = fees.getByRole("spinbutton", { name: /^Tickets\b(?! per order)/u });
  const size = fees.getByRole("spinbutton", { name: /Tickets per order/ });
  const amounts = fees.getByRole("definition");
  await price.fill("2.07");
  await tickets.fill("5");
  await expect(amounts).toHaveText(["3", "10.35 zł", "0.35 zł", "1.20 zł", "8.80 zł"]);
  await size.fill("5");
  await expect(amounts).toHaveText(["1", "10.35 zł", "0.36 zł", "0.60 zł", "9.39 zł"]);
  await expect(size).toBeFocused();

  await price.fill("1.99");
  const minimum = fees.getByText(/Enter 0 for free admission/);
  await expect(minimum).toBeVisible();
  await expect(amounts).toHaveCount(0);
  await price.fill("0");
  await expect(minimum).toBeHidden();
  await expect(amounts).toHaveText(["0", "0.00 zł", "0.00 zł", "0.00 zł", "0.00 zł"]);
  await tickets.clear();
  await expect(amounts).toHaveCount(0);
  await expect(page).toHaveURL(new URL("/pricing/", BASE_URL).href);
});
