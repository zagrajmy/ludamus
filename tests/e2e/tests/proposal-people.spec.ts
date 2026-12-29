import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: "Portrait Shelved Demo" (bootstrap_data.py) came off the timetable after
// Pat Portrait, whom the E2E manager shadowbanned, had signed up for it.
test.use({ storageState: managerState });

test("a proposal that people signed up for shows them, flagged where the organizer shadowbanned them", async ({
  page,
}) => {
  await page.goto("/event/portrait-hall/");
  const proposal = page.getByRole("article").filter({ hasText: "Portrait Shelved Demo" });

  await expect(proposal.getByRole("img", { name: "1 participant enrolled" })).toBeVisible();
  await expect(proposal.getByRole("img", { name: "Pat Portrait (flagged)" })).toBeVisible();
});
