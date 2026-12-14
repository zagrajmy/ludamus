import { readFile } from "node:fs/promises";

import { expect, test } from "./helpers/fixtures";

// The hero's "Other calendars (.ics)" entry downloads the event as one calendar
// entry that any calendar app imports.
test("the event downloads as a calendar file named after it", async ({ page }, testInfo) => {
  await page.goto("/event/kapitularz-2025-anonymized/");
  const trigger = page.getByRole("button", { name: /Add to calendar/ });
  // NOTE: the menu opens on hover, which a click would then toggle shut.
  await trigger.hover();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");

  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { name: "Other calendars (.ics)" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("kapitularz-2025-anonymized.ics");

  const saved = testInfo.outputPath("event.ics");
  await download.saveAs(saved);
  await testInfo.attach("event-calendar-file", { path: saved, contentType: "text/calendar" });
  const ics = await readFile(saved, "utf8");
  expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
  expect(ics).toMatch(/\r\nUID:event-\d+@[^\r\n]+\r\n/);
  expect(ics).toMatch(/\r\nLOCATION:[^\r\n]*4 Assembly Concourse/);
  expect(ics).toMatch(/\r\nURL:\S+\/event\/kapitularz-2025-anonymized\/\r\n/);
  expect(ics.endsWith("END:VEVENT\r\nEND:VCALENDAR\r\n")).toBe(true);
});
