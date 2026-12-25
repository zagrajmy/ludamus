import { expect, test } from "../../../tests/e2e/tests/helpers/fixtures";
import { DENSE_EVENT_URL } from "../../../tests/e2e/tests/helpers/urls";

test("searching and clearing keeps both selected tracks and excludes the others", async ({
  page,
}) => {
  const params = new URLSearchParams({ track: JSON.stringify(["Cosplay", "Workshops"]) });
  await page.goto(`${DENSE_EVENT_URL}?${params}`);
  const search = page.getByRole("textbox", { name: "Search by name or text..." });
  const cosplay = page.getByRole("link", { name: /^Open details for Cosplay:/ });
  const workshops = page.getByRole("link", { name: /^Open details for Workshops:/ });
  const contests = page.getByRole("link", { name: /^Open details for Contests:/ });

  await expect(cosplay.first()).toBeVisible();
  await expect(workshops.first()).toBeVisible();
  await expect(contests).toHaveCount(0);
  await search.fill("workshops:");
  await expect(cosplay).toHaveCount(0);
  await expect(workshops.first()).toBeVisible();
  await search.clear();
  await expect(cosplay.first()).toBeVisible();
  await expect(workshops.first()).toBeVisible();
  await expect(contests).toHaveCount(0);
});
