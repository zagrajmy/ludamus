import { type Page } from "bloodwright-core/test";

import { attachArtifacts } from "./helpers/artifacts";
import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: gilded-bazaar is public and holds one accepted session nobody has
// placed (bootstrap_data.py). Placing it after publication is an erratum;
// afterEach takes it off again so a retry starts from the seed. Other specs
// place the same session, so the rows here are the newest that name it.
const TIMETABLE_URL = "/panel/event/gilded-bazaar/timetable/";
const ERRATA_URL = "/panel/event/gilded-bazaar/errata/";
const TITLE = "Brass Lantern Tale";

const toAssign = (page: Page) => page.getByRole("region", { name: "Sessions to assign" });
const room = (page: Page) =>
  page.getByRole("region", { name: "Schedule" }).getByRole("group", { name: "Brass Room" });
const added = (page: Page) =>
  page.getByRole("row").filter({ hasText: `${TITLE} was added to the agenda` });

test.use({ storageState: managerState });

test.afterEach(async ({ page }) => {
  await page.goto(TIMETABLE_URL);
  await expect(room(page)).toBeVisible();
  if ((await room(page).getByRole("button", { name: TITLE }).count()) > 0) {
    await room(page).getByRole("button", { name: TITLE }).click();
    await page.getByRole("button", { name: "Unassign" }).click();
    await expect(toAssign(page).getByRole("button", { name: TITLE })).toBeVisible();
  }
});

test("a session placed after publication is an erratum to star and tick off as announced", async ({
  page,
}, testInfo) => {
  await page.goto(TIMETABLE_URL);
  await toAssign(page).getByRole("button", { name: TITLE }).click();
  await page.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(page.getByText("Click a position on the grid")).toBeVisible();
  await room(page).click({ position: { x: 20, y: 5 } });
  await expect(room(page).getByRole("button", { name: TITLE })).toBeVisible();

  await page.goto(ERRATA_URL);
  await expect(page.getByRole("heading", { name: "Errata" })).toBeVisible();
  const row = added(page).first();
  await expect(row).toContainText("Brass Room");
  await expect(row).toContainText("To announce");

  await row.getByRole("button", { name: `Show ${TITLE} first` }).click();
  await expect(added(page).first()).toContainText("Important");
  await expect(
    added(page)
      .first()
      .getByRole("button", { name: `Stop showing ${TITLE} first` }),
  ).toBeVisible();

  await added(page)
    .first()
    .getByRole("button", { name: `Mark ${TITLE} as announced` })
    .click();
  const announced = added(page).filter({ hasText: "Announced" }).first();
  await expect(announced).toContainText("Important");
  await expect(
    announced.getByRole("button", { name: `Undo the announcement of ${TITLE}` }),
  ).toBeVisible();

  await attachArtifacts(testInfo, {
    name: "panel-errata",
    region: page.getByRole("table"),
    facts: { session: TITLE, room: "Brass Room", status: "Announced", important: true },
  });
});
