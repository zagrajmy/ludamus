import { type Page } from "bloodwright-core/test";

import { expect, test } from "./helpers/fixtures";

// The landing page's six-acts walkthrough: it moves on to the next act by
// itself while it is in view, a digit key jumps to an act, and a reader who
// picks an act takes over from the timer.
const act = (page: Page, number: string) =>
  page.getByRole("radio", { name: new RegExp(`^${number}\\b`) });

const showStage = async (page: Page) => {
  await page.clock.install();
  await page.goto("/");
  const stage = page.getByRole("group", { name: "The programme grid, scrollable sideways" });
  await stage.scrollIntoViewIfNeeded();
  await expect(act(page, "01")).toBeChecked();
  return stage;
};

test.describe("Landing walkthrough", () => {
  test("moves on to the next act by itself while it is in view", async ({ page }) => {
    await showStage(page);

    await page.clock.runFor(6500);
    await expect(act(page, "02")).toBeChecked();

    await page.clock.runFor(6000);
    await expect(act(page, "03")).toBeChecked();
  });

  test("a digit key jumps to that act", async ({ page }) => {
    const stage = await showStage(page);

    await stage.focus();
    await page.keyboard.press("4");

    await expect(act(page, "04")).toBeChecked();
  });

  test("stops moving on once the reader picks an act", async ({ page }) => {
    const stage = await showStage(page);

    await stage.focus();
    await page.keyboard.press("3");
    await expect(act(page, "03")).toBeChecked();

    await page.clock.runFor(13_000);
    await expect(act(page, "03")).toBeChecked();
  });
});
