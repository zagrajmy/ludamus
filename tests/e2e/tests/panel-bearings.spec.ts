import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// An organizer moving around the panel never loses the sidebar, the sphere's
// name or the event they are working on, whatever settings page they open.

test.use({ storageState: managerState });

const SPHERE_PAGES = [
  { tab: "Organization announcements", path: "/multiverse/panel/announcements/" },
  { tab: "Import connections", path: "/multiverse/panel/connections/" },
];

test("an organizer walks the sphere settings tabs without leaving the panel", async ({
  page,
}, testInfo) => {
  await page.goto("/multiverse/panel/");
  const sections = page.getByRole("tablist", { name: "Sphere settings sections" });
  await expect(sections.getByRole("tab", { name: "General" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const visited: string[] = [];

  for (const { tab, path } of SPHERE_PAGES) {
    await sections.getByRole("tab", { name: tab }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("heading", { level: 2, name: tab })).toBeVisible();
    await expect(page.getByRole("main").getByText("Root Domain Sphere").first()).toBeVisible();
    await expect(sections.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    const sidebar = page.getByRole("navigation", { name: "Panel sections" });
    await expect(sidebar.getByRole("link", { name: "Sphere settings" })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Team" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Event" })).toBeVisible();
    visited.push(page.url());
  }

  await sections.getByRole("tab", { name: "General" }).click();
  await expect(page).toHaveURL(/\/multiverse\/panel\/$/);
  await expect(page.getByRole("button", { name: "Save Settings" })).toBeVisible();
  await testInfo.attach("sphere-tabs.json", {
    body: JSON.stringify({ visited }),
    contentType: "application/json",
  });
});

test("an organizer starts a new announcement and a new connection from the panel and can cancel", async ({
  page,
}) => {
  const sidebar = page.getByRole("navigation", { name: "Panel sections" });

  await page.goto("/multiverse/panel/announcements/");
  await page.getByRole("link", { name: "New announcement" }).first().click();
  await expect(page.getByRole("heading", { level: 2, name: "New announcement" })).toBeVisible();
  await expect(sidebar.getByRole("link", { name: "Sphere settings" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Title" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Published" })).toBeChecked();
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/\/multiverse\/panel\/announcements\/$/);

  await page.goto("/multiverse/panel/connections/");
  await expect(
    page.getByRole("table", { name: "Import connections for this sphere" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "New connection" }).first().click();
  await expect(page.getByRole("heading", { level: 2, name: "New connection" })).toBeVisible();
  await expect(sidebar.getByRole("link", { name: "Sphere settings" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Secret" })).toBeVisible();
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/\/multiverse\/panel\/connections\/$/);
});

test("the team page names the event the organizer is working on and offers both roles", async ({
  page,
}) => {
  await page.goto("/panel/event/sunhaven-festival/");
  await expect(page.getByRole("main").getByText("Event:")).toBeVisible();
  // The seed dates the event from the moment it runs, so the day itself is not asserted, and an
  // event that crosses midnight names both its days.
  const eventDay = page.getByRole("main").getByText(/^\s*\d{2} \w{3}( - \d{2} \w{3})? \d{4}\s*$/);
  await expect(eventDay.first()).toBeVisible();

  await page
    .getByRole("navigation", { name: "Panel sections" })
    .getByRole("link", { name: "Team" })
    .click();
  await expect(page.getByRole("heading", { level: 2, name: "Team" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Event" })).toHaveValue(/.+/);
  await expect(page.getByRole("main")).toContainText(/Event:\s*\d{2} \w{3}( - \d{2} \w{3})? \d{4}/);

  const role = page.getByRole("group", { name: "Role" });
  const manager = role.getByRole("radio", { name: /^Manager/ });
  const comms = role.getByRole("radio", { name: /^Comms/ });
  await expect(manager).toBeChecked();
  await comms.check();
  await expect(manager).not.toBeChecked();
  await manager.focus();
  await page.keyboard.press("ArrowDown");
  await expect(comms).toBeChecked();
});

test("an organizer turns the event chat on for one event and back to the sphere default", async ({
  page,
}, testInfo) => {
  const settings = "/panel/event/ticket-fair/settings/";
  await page.goto(settings);
  const chat = page.getByRole("combobox", { name: "Event chat", exact: true });
  const offered = await chat.evaluate((select: HTMLSelectElement) =>
    [...select.options].map((option) => option.label),
  );
  expect(offered).toHaveLength(3);
  expect(offered[0]).toMatch(/^Use sphere default \(currently: (on|off)\)$/);
  expect(offered.slice(1)).toEqual(["On", "Off"]);
  await expect(
    page.getByText("everyone with a place or on a waitlist, the hosts and the organizers"),
  ).toBeVisible();
  const chosen = () =>
    chat.evaluate((select: HTMLSelectElement) => select.selectedOptions[0]?.label ?? "");
  const before = await chosen();

  await chat.selectOption({ label: "On" });
  await page.getByRole("button", { name: "Save Settings" }).first().click();
  await page.waitForLoadState("networkidle");
  await page.goto(settings);
  await expect.poll(chosen).toBe("On");

  await chat.selectOption({ index: 0 });
  await page.getByRole("button", { name: "Save Settings" }).first().click();
  await page.waitForLoadState("networkidle");
  await page.goto(settings);
  await expect.poll(chosen).toMatch(/^Use sphere default/);
  await testInfo.attach("event-chat.json", {
    body: JSON.stringify({ before }),
    contentType: "application/json",
  });
});

test("the event settings page marks what must be filled and asks for the name before deleting", async ({
  page,
}) => {
  await page.goto("/panel/event/sunhaven-festival/settings/");
  await expect(page.getByRole("textbox", { name: "Slug (required)" })).toHaveValue(
    "sunhaven-festival",
  );
  await expect(page.getByRole("textbox", { name: "Start time (required)" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "End time (required)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Logo" })).toBeVisible();
  await expect(page.getByText("Shown on the printable schedule.")).toBeVisible();
  const removal = page.getByRole("region", { name: "Delete event" });
  await expect(
    removal.getByRole("textbox", { name: /Type the event's name to confirm.*\(required\)/ }),
  ).toBeVisible();
});

test("a bookmarked address for a new availability window opens the list with the form on that day", async ({
  page,
}, testInfo) => {
  await page.goto("/panel/event/slot-con/settings/availability/create/?date=2027-01-03");
  await expect(page).toHaveURL(/\/settings\/availability\/\?create=1&date=2027-01-03$/);
  await expect(page.getByRole("tab", { name: "Availability windows" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const form = page.getByRole("dialog", { name: "New availability window" });
  await expect(form.getByRole("textbox", { name: "Date (required)", exact: true })).toHaveValue(
    "2027-01-03",
  );
  await expect(form.getByRole("textbox", { name: "End date (required)" })).toHaveValue(
    "2027-01-03",
  );
  await expect(form.getByRole("textbox", { name: "Start time (required)" })).toBeVisible();
  await expect(form.getByRole("textbox", { name: "End time (required)" })).toBeVisible();

  await page.goto("/panel/event/slot-con/settings/availability/create/");
  await expect(page).toHaveURL(/\/settings\/availability\/\?create=1$/);
  await expect(page.getByRole("dialog", { name: "New availability window" })).toBeVisible();
  await page
    .getByRole("dialog", { name: "New availability window" })
    .getByRole("button", { name: "Cancel" })
    .click();
  await expect(page.getByRole("dialog", { name: "New availability window" })).toBeHidden();
  await testInfo.attach("availability-bookmark.json", {
    body: JSON.stringify({ landed: page.url() }),
    contentType: "application/json",
  });
});
