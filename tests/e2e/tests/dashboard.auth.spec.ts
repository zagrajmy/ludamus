import { analyzePageAccessibility } from "./helpers/a11y";
import { attachArtifacts } from "./helpers/artifacts";
import { expect, test } from "./helpers/fixtures";

// The root domain serves the pitch to a visitor (landing.spec.ts) and this
// page to a member. Both seeded rows it leans on — the tester's own encounter
// and the foreign sphere's published event — come from bootstrap_data.py.
test.describe("Dashboard", () => {
  test("the root domain hands a signed-in member their own page", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { name: "Your dashboard" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Coming up" })).toBeVisible();
    await expect(page.getByText("Backyard Tactics Night").first()).toBeVisible();
    await expect(page.getByText("You organize this").first()).toBeVisible();
  });

  test("bookmarks from another sphere's event wait in coming up", async ({ page }) => {
    await page.goto("/dashboard/");

    const comingUp = page.getByRole("region", { name: "Coming up" });
    const card = comingUp.getByRole("link", { name: /Starred Dungeon Crawl/ });
    await expect(card).toBeHidden();
    await comingUp.getByText(/Show \d+ more/).click();
    await expect(card).toBeVisible();
    await expect(card).toContainText("Foreign Programme");
    await expect(card).toContainText("Bookmarked · 5 spots left");
    await expect(card).toHaveAttribute(
      "href",
      /^https?:\/\/foreign\.localhost:8000\/event\/foreign-programme\/\?session=\d+$/,
    );
  });

  test("coming up says where the member waits and offers a held seat to claim", async ({
    page,
  }) => {
    await page.goto("/dashboard/");

    const comingUp = page.getByRole("region", { name: "Coming up" });
    const waitlisted = comingUp.locator("article").filter({ hasText: "Waitlisted Heist" });
    await expect(waitlisted).toContainText("On the waiting list");
    await expect(waitlisted.getByRole("button")).toHaveCount(0);

    const offered = comingUp.locator("article").filter({ hasText: "Offered Duel" });
    await expect(offered).toContainText("A seat is held for you until");
    await expect(offered.getByRole("button", { name: "Claim my spot" })).toBeVisible();
  });

  test("past events list where the member has been, with the year", async ({ page }) => {
    await page.goto("/dashboard/");

    const past = page.getByRole("region", { name: "Past events" });
    const card = past.getByRole("link", { name: /Last Year's Convention/ });
    await expect(card).toBeVisible();
    await expect(card).toContainText(/\d{4}/);
  });

  // NOTE: a session without a cover shows its event's, and organizers put
  // sponsors' logos on those. The upload guide promises the middle 6:1 band
  // survives, so no width may draw the strip any wider than that.
  test("never draws a cover strip wider than the upload guide's 6:1 band", async ({ page }) => {
    const ratios: Record<number, number> = {};
    for (const width of [375, 900, 1023, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/dashboard/");
      const row = page.getByRole("region", { name: "Coming up" }).locator("article").filter({
        hasText: "Waitlisted Heist",
      });
      const cover = (await row.locator("[data-cover]").boundingBox())!;
      ratios[width] = cover.width / cover.height;
      expect(ratios[width]).toBeLessThanOrEqual(6.01);
    }
    await attachArtifacts(test.info(), {
      name: "dashboard-cover-shape",
      region: page.getByRole("main"),
      facts: { ratios },
    });
  });

  for (const width of [375, 1440]) {
    test(`keeps your spheres with the agenda, rows lined up, and past events last at ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1080 });
      await page.goto("/dashboard/");

      const agenda = page.getByRole("region", { name: "Coming up" });
      const spheres = page.getByRole("region", { name: "In your spheres" });
      const forYou = page.getByRole("region", { name: "For you" });
      const discover = page.getByRole("region", { name: "Spheres to discover" });
      const past = page.getByRole("region", { name: "Past events" });
      await expect(spheres).toBeVisible();
      await expect(past).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const boxes = {
        agenda: await agenda.boundingBox(),
        spheres: await spheres.boundingBox(),
        forYou: await forYou.boundingBox(),
        discover: await discover.boundingBox(),
        past: await past.boundingBox(),
      };
      expect(boxes.spheres!.x).toBe(boxes.agenda!.x);
      expect(boxes.spheres!.y).toBeGreaterThanOrEqual(boxes.agenda!.y + boxes.agenda!.height);
      expect(boxes.past!.y).toBeGreaterThanOrEqual(boxes.spheres!.y + boxes.spheres!.height);
      expect(boxes.past!.y).toBeGreaterThanOrEqual(boxes.discover!.y + boxes.discover!.height);
      if (width >= 1024) {
        expect(boxes.forYou!.x).toBeGreaterThan(boxes.spheres!.x + boxes.spheres!.width);
        expect(boxes.forYou!.y).toBe(boxes.agenda!.y);
        expect(boxes.discover!.y).toBe(boxes.spheres!.y);
      } else
        expect(boxes.forYou!.y).toBeGreaterThanOrEqual(boxes.spheres!.y + boxes.spheres!.height);
      const main = page.getByRole("main");
      await page.setViewportSize({
        width,
        height: await main.evaluate((el) => el.scrollHeight + 128),
      });
      await attachArtifacts(testInfo, {
        name: `dashboard-layout-${width}`,
        region: page.getByRole("main"),
        facts: { width, boxes },
      });
    });
  }

  test("subscribing follows a sphere, and email is a separate yes, alone or with it", async ({
    page,
  }) => {
    await page.goto("/dashboard/");

    const card = page.locator("article").filter({ hasText: "Foreign Programme" });
    await card.getByRole("button", { name: "Subscribe", exact: true }).click();

    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("notify you");
    await expect(dialog.locator('[data-confirm-icon="bell-alert"]')).toBeVisible();
    await expect(dialog.locator('[data-confirm-icon="exclamation-triangle"]')).toBeHidden();
    await expect(
      dialog.getByRole("checkbox", { name: "Also email me about new events" }),
    ).not.toBeChecked();
    await dialog.getByRole("button", { name: "Subscribe", exact: true }).click();

    await expect(card.getByRole("button", { name: "Subscribed" })).toBeVisible();
    await expect(card.getByText("Emails on")).toBeHidden();

    await card.getByRole("button", { name: "Get emails" }).click();
    await expect(dialog).toContainText("email you");
    await expect(dialog.getByRole("checkbox")).toBeHidden();
    await dialog.getByRole("button", { name: "Get emails" }).click();

    await expect(card.getByText("Emails on")).toBeVisible();
    await expect(card.getByRole("button", { name: "Get emails" })).toBeHidden();

    await card.getByRole("button", { name: "Subscribed" }).click();
    await expect(card.getByText("Emails on")).toBeHidden();

    // The same two answers in one step: the dialog's own checkbox.
    await card.getByRole("button", { name: "Subscribe", exact: true }).click();
    await dialog.getByRole("checkbox", { name: "Also email me about new events" }).check();
    await dialog.getByRole("button", { name: "Subscribe", exact: true }).click();

    await expect(card.getByRole("button", { name: "Subscribed" })).toBeVisible();
    await expect(card.getByText("Emails on")).toBeVisible();

    await page.goto("/crowd/profile/notifications/");
    await expect(
      page.getByRole("paragraph").filter({ hasText: "Foreign Programme" }),
    ).toContainText("Emails on");

    // Leave the account as it was found, so a re-run starts from the same
    // state the first one did.
    await page.goto("/dashboard/");
    await card.getByRole("button", { name: "Subscribed" }).click();
    await expect(card.getByRole("button", { name: "Subscribe", exact: true })).toBeVisible();
  });

  test("has no critical or serious axe violations", async ({ page }) => {
    await page.goto("/dashboard/");

    await expect(page.getByRole("heading", { name: "Your dashboard" })).toBeVisible();

    await analyzePageAccessibility(page);
  });
});
