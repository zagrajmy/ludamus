import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: answers-lab holds one pending proposal that answers two of the event's
// questions: a public pick-list and a free text that is not public
// (bootstrap_data.py). Nothing here accepts it, so both tests read it.

test.use({ storageState: managerState });

const TITLE = "Answered Proposal Demo";

test.describe("A proposal's answers, for the organizer", () => {
  test("show as pills on the card in the review queue", async ({ page }) => {
    await page.goto("/event/answers-lab/");

    const card = page.getByRole("article").filter({ hasText: TITLE });
    await expect(card.getByRole("link", { name: `Review proposal ${TITLE}` })).toBeVisible();
    await expect(card.getByText("Blades in the Dark")).toBeVisible();
    await expect(card.getByText("Wanderhome")).toBeVisible();
    await expect(card.getByText("16+")).toBeVisible();
    await expect(card.getByText("A projector and a whiteboard")).toHaveCount(0);
  });

  test("show in full on the review page, the ones that are not public too", async ({ page }) => {
    await page.goto("/event/answers-lab/");
    // NOTE: the card's description sits above its stretched link, so a pointer
    // click lands on the text; the keyboard reaches the link itself.
    await page.getByRole("link", { name: `Review proposal ${TITLE}` }).press("Enter");
    await expect(page.getByRole("heading", { name: "Schedule it" })).toBeVisible();

    await expect(page.getByRole("heading", { name: "Game system" })).toBeVisible();
    await expect(page.getByText("Blades in the Dark", { exact: true })).toBeVisible();
    await expect(page.getByText("Wanderhome", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Table needs" })).toBeVisible();
    await expect(page.getByText("A projector and a whiteboard")).toBeVisible();
  });
});
