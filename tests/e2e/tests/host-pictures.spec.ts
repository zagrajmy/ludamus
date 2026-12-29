import { type Locator } from "@playwright/test";

import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: Pat Portrait (bootstrap_data.py) signed in with a service that sent a
// picture, and the E2E manager shadowbanned them. On Portrait Hall Pat runs one
// session and waits for an answer on another proposal.
const EVENT = "/event/portrait-hall/";
const PICTURE = "/static/logo.png";
const HOST = "Pat Portrait";
const FLAGGED_HOST = "Pat Portrait (flagged)";

const showsPicture = async (avatar: Locator) => {
  await expect(avatar).toBeVisible();
  await expect(avatar.locator("img")).toHaveAttribute("src", PICTURE);
};

test("a host's sign-in picture shows on the card, in the dialog and on the enrollment page", async ({
  page,
}) => {
  await page.goto(EVENT);
  const card = page.getByRole("article").filter({ hasText: "Portrait Host Demo" });
  await showsPicture(card.getByRole("img", { name: HOST }));

  await page.getByRole("link", { name: "Open details for Portrait Host Demo" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Portrait Host Demo" });
  await showsPicture(dialog.getByRole("img", { name: HOST }).first());
});

test.describe("The organizer who shadowbanned the host", () => {
  test.use({ storageState: managerState });

  test("sees the host's picture, flagged, on the proposal that waits for a review", async ({
    page,
  }) => {
    await page.goto(EVENT);
    const proposal = page.getByRole("article").filter({ hasText: "Portrait Proposal Demo" });
    await showsPicture(proposal.getByRole("img", { name: FLAGGED_HOST }));
  });

  test("sees the host's picture on the enrollment page", async ({ page }) => {
    await page.goto(EVENT);
    await page.getByRole("link", { name: "Open details for Portrait Host Demo" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "Portrait Host Demo" });
    await dialog.getByRole("link", { name: "with others" }).click();
    await expect(page.getByRole("heading", { name: "Portrait Host Demo", level: 1 })).toBeVisible();
    await showsPicture(page.getByRole("img", { name: HOST }).first());
  });
});
