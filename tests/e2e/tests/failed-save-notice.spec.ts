import { type Page } from "@playwright/test";

import { attachArtifacts } from "./helpers/artifacts";
import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: harbour-days (bootstrap_confirmations.py). Every save here is stopped on its way, so
// nothing in the seed changes.
const DASHBOARD_URL = "/panel/event/harbour-days/timetable/confirmations/";
const NOT_SAVED =
  "Something went wrong on our side and your change wasn't saved. Please try again.";

const stopSaves = (page: Page, how: "server error" | "no connection") =>
  page.route("**/timetable/confirmations/**", async (route) => {
    if (route.request().method() === "GET") return route.fallback();
    return how === "server error"
      ? route.fulfill({ status: 500, contentType: "text/html", body: "<h1>Server error</h1>" })
      : route.abort("connectionrefused");
  });

test.use({ storageState: managerState });

for (const how of ["server error", "no connection"] as const) {
  test(`a save lost to a ${how} says so and leaves the page alone`, async ({ page }, testInfo) => {
    await page.goto(DASHBOARD_URL);
    await page.getByRole("link", { name: "Main Programme" }).click();
    await expect(page.getByText("Ada McCall")).toBeVisible();
    await stopSaves(page, how);

    await page.getByRole("button", { name: "Confirm everything" }).first().click();

    const notices = page.getByRole("region", { name: "Notifications" });
    await expect(notices.getByText(NOT_SAVED)).toBeVisible();
    await expect(page.getByText("Ada McCall")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Server error" })).toHaveCount(0);
    await attachArtifacts(testInfo, {
      name: `failed-save-${how.replace(" ", "-")}`,
      region: notices,
      facts: { how, notice: NOT_SAVED },
    });
  });
}
