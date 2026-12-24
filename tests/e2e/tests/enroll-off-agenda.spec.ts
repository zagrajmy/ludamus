import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// A proposal not yet on the agenda has no enrollment. Someone who is not
// already on its list and opens its enrollment address is sent to the home
// page with the reason, not to the event page.
test.describe("Enrollment for a session off the agenda", () => {
  test.use({ storageState: managerState });

  test("sends a visitor home with the reason", async ({ page }) => {
    await page.goto("/event/autumn-open/");
    const review = page.getByRole("link", { name: "Review proposal Open Table Proposal" });
    const href = await review.getAttribute("href");
    const id = /\/session\/(\d+)\/accept\/$/.exec(href ?? "")?.[1];
    expect(id).toBeDefined();

    await page.goto(`/event/autumn-open/session/${id}/enrollment/`);

    await expect(page).toHaveURL(/^http:\/\/[^/]+\/$/);
    await expect(
      page.getByText("No enrollment configuration is available for this session."),
    ).toBeVisible();
  });
});
