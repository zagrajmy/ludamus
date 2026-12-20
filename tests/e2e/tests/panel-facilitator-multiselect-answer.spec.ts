import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: answer-lab (bootstrap_data.py) has one facilitator, Nora Vex, who
// answered the multi-select "Languages" field with Polish and English.
test.describe("Panel facilitator detail, an answer with several choices", () => {
  test.use({ storageState: managerState });

  test("lists the chosen options as words, not as a data structure", async ({ page }) => {
    await page.goto("/panel/event/answer-lab/facilitators/nora-vex/");

    const main = page.getByRole("main");
    await expect(main.getByRole("term").filter({ hasText: "Languages" })).toBeVisible();
    await expect(main.getByRole("definition").filter({ hasText: "Polish" })).toHaveText(
      "Polish, English",
    );
  });
});
