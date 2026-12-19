import { expect, test } from "./helpers/fixtures";

// NOTE: Ctrl/Cmd+P on the event page would print the interactive page. The
// page takes the shortcut to the print-ready schedule instead, except while
// the visitor types in a field.

const eventUrl = "/event/kapitularz-2025-anonymized/";

test.describe("The print shortcut on the event page", () => {
  test("opens the print-ready schedule", async ({ page }) => {
    await page.goto(eventUrl);
    await expect(
      page.getByRole("heading", { level: 1, name: "Kapitularz 2025 Anonymized" }),
    ).toBeVisible();

    await expect(async () => {
      await page.keyboard.press("Control+p");
      await expect(page).toHaveURL(/\/event\/kapitularz-2025-anonymized\/print\//, {
        timeout: 2000,
      });
    }).toPass();
    await expect(page.getByRole("region", { name: "Print preview" })).toBeVisible();
  });
});
