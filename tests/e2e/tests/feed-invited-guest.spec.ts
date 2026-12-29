import { expect, test } from "./helpers/fixtures";

// NOTE: "Late Night Tactics" (bootstrap_data.py) has six places. Nobody signed up, but
// a guest without an account accepted the invitation from their calendar.
test("a guest who accepted without an account takes a spot on the feed's card", async ({
  page,
}) => {
  await page.goto("http://feed.localhost:8000/");
  const card = page.getByRole("link").filter({ hasText: "Late Night Tactics" });

  await expect(card.getByText("5 spots left")).toBeVisible();
});
