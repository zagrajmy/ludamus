import { expect, test } from "./helpers/fixtures";

// NOTE: opens-soon has one enrollment window, which starts in three days
// (bootstrap_data.py). Until then the dialog draws the way in where it will
// appear, shut, and says when it opens.

test.describe("The session dialog before enrollment opens, signed in", () => {
  test("shows a shut Enroll button described by the opening date", async ({ page }) => {
    await page.goto("/event/opens-soon/");
    // NOTE: the card's description sits above its stretched link, so a pointer
    // click lands on the text; the keyboard reaches the link itself.
    await page.getByRole("link", { name: "Open details for Doors Not Open Demo" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "Doors Not Open Demo" });
    await expect(dialog).toBeVisible();

    const enroll = dialog.getByRole("button", { name: "Enroll", exact: true });
    await expect(enroll).toBeDisabled();
    await expect(enroll).toHaveAccessibleDescription(/^Your enrollment opens .+ at \d{1,2}:\d{2}$/);
    await expect(dialog.getByRole("link", { name: "Login to Enroll" })).toHaveCount(0);
  });
});
