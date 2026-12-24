import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: roster-lab (bootstrap_data.py) has the category "Roster Games" with
// twelve proposals, the track "Roster Track", the select personal-data field
// "Shirt size" and the facilitator Ada Quill.
const PANEL = "/panel/event/roster-lab";

test.describe("Panel page details", () => {
  test.use({ storageState: managerState });

  test("the tracks page explains what tracks are", async ({ page }) => {
    await page.goto(`${PANEL}/tracks/`);

    await page.getByLabel("What are tracks?").click();

    await expect(
      page.getByText("Tracks let you group proposals by thematic area.", { exact: false }),
    ).toBeVisible();
  });

  test("the venues page explains what venues are", async ({ page }) => {
    await page.goto(`${PANEL}/venues/`);

    await page.getByLabel("What are venues?").click();

    await expect(
      page.getByText(
        "Build the physical hierarchy here, from buildings and floors down to rooms.",
        {
          exact: false,
        },
      ),
    ).toBeVisible();
  });

  test("an export with every column unticked asks for one", async ({ page }) => {
    await page.goto(`${PANEL}/proposals/export/`);

    for (const box of await page
      .getByRole("list", { name: "Columns" })
      .getByRole("checkbox")
      .all()) {
      await box.uncheck();
    }
    await page.getByRole("button", { name: "Download .ods" }).click();

    await expect(page.getByRole("alert")).toContainText("Pick at least one column to export.");
  });

  test("a proposal's history tab is named Change history", async ({ page }) => {
    await page.goto(`${PANEL}/proposals/?search=Amber`);
    await page.getByRole("table").getByRole("link", { name: "Amber Road" }).click();

    await expect(page.getByRole("heading", { name: "Amber Road" })).toBeVisible();
    await page.getByRole("tab", { name: "Change history" }).click();
    await expect(page).toHaveURL(/\/history\/$/);
    await expect(page.getByRole("tab", { name: "Change history" })).toBeVisible();
  });

  test("the track form says which track it edits", async ({ page }) => {
    await page.goto(`${PANEL}/tracks/roster-track/edit/`);

    await expect(page.getByText("Roster Lab Convention · Tracks · Roster Track")).toBeVisible();
  });

  test("a personal-data field says its type is fixed", async ({ page }) => {
    await page.goto(`${PANEL}/cfp/personal-data/shirt-size/edit/`);

    await expect(page.getByText("Field type cannot be changed after creation.")).toBeVisible();
  });

  test("a category's settings count the proposals a change will not reach", async ({ page }) => {
    await page.goto(`${PANEL}/cfp/roster-games/`);

    await expect(
      page.getByText("There are 12 existing proposals for this category."),
    ).toBeVisible();
  });

  test("the facilitator form says how an organizer takes a facilitator on", async ({ page }) => {
    await page.goto(`${PANEL}/facilitators/ada-quill/edit/`);

    await expect(
      page.getByText(
        "The organizer handling this facilitator. Take them on from the facilitator list.",
      ),
    ).toBeVisible();
  });

  test("the copy page of a space is titled after what it does and names the space", async ({
    page,
  }) => {
    // NOTE: proposal-cards (bootstrap_data.py) has the venue "Cards Venue".
    await page.goto("/panel/event/proposal-cards/venues/");
    await page.getByRole("button", { name: "More actions for Cards Venue", exact: true }).click();
    await page.getByRole("link", { name: "Copy to event" }).click();

    await expect(page.getByRole("heading", { name: "Copy space" })).toBeVisible();
    await expect(page.getByText("Proposal Cards Convention · Cards Venue")).toBeVisible();
  });
});
