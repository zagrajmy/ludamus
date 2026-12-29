import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

test.describe("What an organizer's form says before it is filled in", () => {
  test.use({ storageState: managerState });

  // NOTE: roster-lab (bootstrap_data.py) asks three host questions, none of them public.
  test("a host question says who will see the answer", async ({ page }) => {
    await page.goto("/panel/event/roster-lab/facilitators/create/");
    await expect(
      page.getByRole("textbox", { name: /^Dietary notes\s*organizers only/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: /^Shirt size\s*organizers only/i }),
    ).toBeVisible();
  });

  // NOTE: the sphere has connections and one kind of integration, so there is a first answer.
  test("a new integration starts with an implementation and a connection chosen", async ({
    page,
  }) => {
    await page.goto("/panel/event/proposal-cards/settings/integrations/add/");
    await expect(page.getByLabel("Implementation")).not.toHaveValue("");
    await expect(page.getByLabel("Connection")).not.toHaveValue("");
  });
});
