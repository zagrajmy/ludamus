import type { Page } from "bloodwright-core/test";

import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: proposal-cards (bootstrap_data.py) has the pending proposal "Glass
// Harbor Workshop": one offered part of the day, and the facilitator
// "Workshop GM" who answered the personal-data field "Pronouns".
const PANEL = "/panel/event/proposal-cards";
const PART = /, \w+ \d+ (morning|afternoon|evening|night)$/i;

async function openDetail(page: Page): Promise<string> {
  await page.goto(`${PANEL}/proposals/?status=all`);
  await page.getByRole("table").getByRole("link", { name: "Glass Harbor Workshop" }).click();
  await expect(page.getByRole("heading", { name: "Glass Harbor Workshop" })).toBeVisible();
  return new URL(page.url()).pathname;
}

test.describe("Panel proposal edit form: offered times and personal data", () => {
  test.use({ storageState: managerState });
  test.describe.configure({ mode: "serial" });

  test("shows the offered times and saves another one", async ({ page }) => {
    const detail = await openDetail(page);
    await page.goto(`${detail}edit/`);

    const times = page.getByRole("group", { name: "When the facilitator could host" });
    await expect(
      times.getByText(
        "Times that would work for this session. These are preferences, not a final schedule.",
      ),
    ).toBeVisible();
    await expect(times.getByRole("checkbox").first()).toBeChecked();
    await times.getByRole("checkbox").nth(1).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect(page.getByText("Proposal updated successfully.")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "When the facilitator could host" }),
    ).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: PART })).toHaveCount(2);
  });

  test("shows each facilitator's personal data and saves a change", async ({ page }) => {
    const detail = await openDetail(page);
    await page.goto(`${detail}edit/`);

    await expect(page.getByRole("heading", { name: "Facilitator personal data" })).toBeVisible();
    const card = page.getByRole("group").filter({ has: page.getByLabel(/Pronouns/) });
    await card.getByText("Workshop GM", { exact: true }).click();
    await expect(card.getByLabel(/Pronouns/)).toHaveValue(/^(they\/them|she\/they)$/);
    await card.getByLabel(/Pronouns/).fill("she/they");
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect(page.getByText("Proposal updated successfully.")).toBeVisible();
    await page.goto(`${PANEL}/facilitators/workshop-gm/`);
    await expect(page.getByText("she/they")).toBeVisible();
  });
});
