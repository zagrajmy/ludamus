import path from "node:path";

import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// NOTE: "Rowan Hall Weekend" (bootstrap_data.py) is seeded for this spec alone: its sessions
// sit on a private track, and one person took a seat in each before the track went private.
// Giving a seat back cannot be undone, so each attempt takes its own session.
const holder = path.join(__dirname, "..", ".auth-state-e2e-backstage-holder.json");
const EVENT = "/event/rowan-hall/";

test.use({ storageState: holder });

test("a seat on a track that went private can still be opened and given back", async ({
  page,
  browser,
}, testInfo) => {
  const title = `Curtain Call ${testInfo.retry}`;
  await page.goto(EVENT);
  await expect(page.getByRole("heading", { name: "Rowan Hall Weekend", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: `Open details for ${title}` })).toHaveCount(0);

  await page.goto("/");
  const link = await page.getByRole("link", { name: title }).first().getAttribute("href");
  const sessionId = new URL(link ?? "", page.url()).searchParams.get("session");
  const enrollment = `${EVENT}session/${sessionId}/enrollment/`;

  // To anyone without a place the session does not exist.
  const stranger = await browser.newPage({ storageState: managerState });
  await stranger.goto(enrollment);
  await expect(stranger.getByText("Session not found.")).toBeVisible();
  await stranger.close();

  await page.goto(enrollment);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await page.getByRole("checkbox", { name: /^Include You/ }).uncheck();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Cancelled: Backstage Holder")).toBeVisible();

  await page.goto(enrollment);
  await expect(page.getByText("Session not found.")).toBeVisible();
});
