import { expect, test } from "../../../tests/e2e/tests/helpers/fixtures";
import { DENSE_EVENT_URL } from "../../../tests/e2e/tests/helpers/urls";

test("editing a search keeps the query current when the same rooms match", async ({ page }) => {
  await page.goto(`${DENSE_EVENT_URL}?view=rooms`);
  const search = page.getByRole("textbox", { name: "Search by name or text..." });
  const matches = page
    .getByRole("region", { name: "Rooms schedule" })
    .getByRole("link", { name: /^Open details for / });

  await search.fill("handover");
  await expect(matches).toHaveCount(2);
  await search.pressSequentially(" slots");
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("handover slots");
  await expect(search).toBeFocused();
  await expect(matches).toHaveCount(2);
  await search.fill("handover 2");
  await expect(matches).toHaveCount(1);
  await expect(matches).toHaveAccessibleName("Open details for Half-hour handover 2");
});

test("equally many results can name different sessions", async ({ page }) => {
  await page.goto("/event/autumn-open/");
  const search = page.getByRole("textbox", { name: "Search by name or text..." });
  const matches = page.getByRole("link", { name: /^Open details for / });
  await search.fill("Mega Strategy Lab");
  await expect(matches).toHaveCount(1);
  await expect(matches).toHaveAccessibleName("Open details for Mega Strategy Lab");
  await search.fill("Cozy Storytellers Circle");
  await expect(matches).toHaveCount(1);
  await expect(matches).toHaveAccessibleName("Open details for Cozy Storytellers Circle");
});
