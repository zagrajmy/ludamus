import path from "node:path";

import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

const superuserState = path.join(__dirname, "..", ".auth-state-superuser.json");

// NOTE: dates and mail texts are put together outside the page's own words, so an app
// can leave these in English while the rest is Polish.
test.beforeEach(async ({ context }, testInfo) => {
  await context.addCookies([
    { name: "django_language", value: "pl", url: testInfo.project.use.baseURL! },
  ]);
});

test("a session's dialog writes its date as a Polish sentence does", async ({ page }) => {
  await page.goto("/event/flag-lab/");
  await page.getByRole("link", { name: "Otwórz szczegóły Flagged Host Demo" }).press("Enter");

  await expect(
    page
      .getByRole("dialog", { name: "Flagged Host Demo" })
      .getByText(
        /, \d+ (stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)/,
      )
      .first(),
  ).toBeVisible();
});

test.describe("An organizer", () => {
  test.use({ storageState: managerState });

  test("reads the days of the time slots in Polish", async ({ page }) => {
    await page.goto("/panel/event/slot-con/settings/availability/");

    await expect(
      page
        .getByRole("heading", { name: /^(Pon|Wt|Śr|Czw|Pt|So|Sob|Nd|Niedz|Wto|Śro|Pią|Nie)\.?, / })
        .first(),
    ).toBeVisible();
  });
});

test.describe("Staff", () => {
  test.use({ storageState: superuserState });

  test("see the statement a person will get in Polish throughout", async ({ page }) => {
    await page.goto("/staff/cases/1/");

    await expect(page.getByText("Fakty i okoliczności:").first()).toBeVisible();
    await expect(page.getByText("What happened:")).toHaveCount(0);
  });
});
