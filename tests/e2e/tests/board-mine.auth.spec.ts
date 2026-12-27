import { attachArtifacts } from "./helpers/artifacts";
import { expect, test } from "./helpers/fixtures";

// NOTE: the default signed-in user writes a draft under a title unique to the
// run; drafts never reach the public board, so nothing needs cleaning up.
test("an author finds their draft under My listings, and the board leaves it out", async ({
  page,
}, testInfo) => {
  const title = `Moonlit draft ${Date.now()}`;
  await page.goto("/board/create/");
  await page.getByLabel("Players").check();
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("What we'll do").fill("A quiet heist");
  await page.getByLabel("When, in your words").fill("Some Sunday");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();

  await page.goto("/board/");
  await expect(page.getByRole("link", { name: title })).toHaveCount(0);
  await page.getByRole("link", { name: "My listings" }).click();

  await expect(page.getByRole("heading", { name: "My listings", level: 1 })).toBeVisible();
  const card = page.getByRole("listitem").filter({ hasText: title });
  await expect(card).toContainText("Draft");
  await expect(card).toContainText("A quiet heist");
  await card.getByRole("link").click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();

  await page.goBack();
  await expect(card).toBeVisible();
  await attachArtifacts(testInfo, {
    name: "board-mine",
    region: page.getByRole("main"),
    facts: { title, status: "Draft" },
  });
});
