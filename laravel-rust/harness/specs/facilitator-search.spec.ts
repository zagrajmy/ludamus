import type { Page } from "bloodwright-core/test";

import { managerState } from "../../../tests/e2e/tests/helpers/auth";
import { expect, test } from "../../../tests/e2e/tests/helpers/fixtures";

const list = "/panel/event/frostfire-con/facilitators/";

test.use({ storageState: managerState });

function recordSearches(page: Page) {
  const searches: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === list) searches.push(url.searchParams.get("search") ?? "");
  });
  return searches;
}

test("typing a facilitator name sends just the finished search", async ({ page }) => {
  await page.goto(list);
  const searches = recordSearches(page);
  const search = page.getByRole("textbox", { name: "Search", exact: true });
  await search.pressSequentially("Alexandria Peters");
  await expect(page).toHaveURL((url) => url.searchParams.get("search") === "Alexandria Peters");
  await expect(search).toBeFocused();
  expect(searches).toEqual(["Alexandria Peters"]);
});

test("Enter and organizer changes include pending text without another search", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto(list);
  const searches = recordSearches(page);
  const search = page.getByRole("textbox", { name: "Search", exact: true });
  await search.fill("Alice");
  await search.press("Enter");
  await expect(page).toHaveURL((url) => url.searchParams.get("search") === "Alice");
  await search.fill("Bob");
  await page.getByLabel("Organizer", { exact: true }).selectOption("mine");
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("search") === "Bob" && url.searchParams.get("organizer") === "mine",
  );
  await page.clock.fastForward(1000);
  expect(searches).toEqual(["Alice", "Bob"]);
});

test("Clear cancels a search even while its own response is pending", async ({ page }) => {
  await page.clock.install();
  await page.goto(`${list}?search=Alice`);
  const searches = recordSearches(page);
  await page.route(`**${list}`, async (route) => {
    await page.clock.fastForward(1000);
    await route.continue();
  });

  const search = page.getByRole("textbox", { name: "Search", exact: true });
  await search.fill("Bob");
  await page.getByRole("link", { name: "Clear", exact: true }).click();
  await expect(page).toHaveURL(list);
  await expect(search).toHaveValue("");
  expect(searches).toEqual([""]);
});
