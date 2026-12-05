import { attachArtifacts } from "./helpers/artifacts";
import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// cinderpeak-con is seeded for panel-crud.spec.ts and read by nothing else, so
// the buckets this spec leaves there disturb no other spec.
const BUCKETS_URL = "/panel/event/cinderpeak-con/session-buckets/";

test.describe("Panel session buckets", () => {
  test.use({ storageState: managerState });

  test("an organizer creates, renames and deletes a bucket", async ({ page }, testInfo) => {
    // Unique per run: a retry or a local rerun meets the rows of the last one.
    const suffix = Date.now();
    const kept = `Ready ${suffix}`;
    const draft = `Copy-edit ${suffix}`;
    const renamed = `Copy-edited ${suffix}`;

    await page.goto(BUCKETS_URL);
    await page.getByRole("link", { name: "New bucket" }).first().click();
    await page.getByLabel("Name").fill(kept);
    await page.getByLabel("Icon").fill("check-circle");
    await page.getByRole("radio", { name: "Green" }).check();
    await page.getByLabel("Order").fill("900");
    await page.getByRole("button", { name: "Save bucket" }).click();
    await expect(page.getByText("Bucket created.")).toBeVisible();

    await page.getByRole("link", { name: "New bucket" }).first().click();
    await page.getByLabel("Name").fill(kept.toUpperCase());
    await page.getByRole("button", { name: "Save bucket" }).click();
    await expect(
      page.getByText("A bucket with this name already exists in this event."),
    ).toBeVisible();

    await page.getByLabel("Name").fill(draft);
    await page.getByLabel("Icon").fill("no-such-icon");
    await page.getByRole("button", { name: "Save bucket" }).click();
    await expect(page.getByText("No icon has this name.")).toBeVisible();

    await page.getByLabel("Icon").fill("pencil");
    await page.getByRole("button", { name: "Save bucket" }).click();
    await expect(page.getByText("Bucket created.")).toBeVisible();

    await page.getByRole("link", { name: `Edit ${draft}` }).click();
    await expect(page.getByLabel("Name")).toHaveValue(draft);
    await page.getByLabel("Name").fill(renamed);
    await page.getByRole("button", { name: "Save bucket" }).click();
    await expect(page.getByText("Bucket saved.")).toBeVisible();

    await expect(page.getByRole("row").filter({ hasText: "Receives new proposals." })).toHaveCount(
      1,
    );
    await attachArtifacts(testInfo, {
      name: "session-buckets",
      region: page.getByRole("table"),
      facts: { url: page.url(), kept, renamed },
    });

    const row = page.getByRole("row").filter({ hasText: renamed });
    await row.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();

    await expect(page.getByText("Bucket deleted.")).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: renamed })).toHaveCount(0);
    await expect(page.getByRole("row").filter({ hasText: kept })).toHaveCount(1);
  });
});
