import path from "node:path";

import { expect, test } from "./helpers/fixtures";

// A signed-in person's everyday pages: the dashboard's shortcuts, the profile
// form, an encounter with a cover, and the page where a seat is taken.

const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

test("the dashboard's shortcuts take a person to the board and to a new encounter", async ({
  page,
}) => {
  await page.goto("/dashboard/");
  await expect(page.getByRole("heading", { level: 1, name: "Your dashboard" })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Board", exact: true }).click();
  await expect(page).toHaveURL(/\/board\/$/);

  await page.goto("/dashboard/");
  await page.getByRole("main").getByRole("link", { name: "Create encounter" }).click();
  await expect(page).toHaveURL(/\/encounters\/create\/$/);
  await expect(page.getByRole("heading", { level: 1, name: "Create encounter" })).toBeVisible();
});

test("the profile form says which field is required and which language is in use", async ({
  page,
}) => {
  await page.goto("/crowd/profile/");
  const personal = page.getByRole("region", { name: "Personal Information" });
  await expect(personal.getByRole("textbox", { name: "Display name (required)" })).toHaveValue(
    "E2E Tester",
  );
  await expect(personal.getByRole("textbox", { name: "email address" })).toBeVisible();
  await expect(personal.getByRole("textbox", { name: "Discord username" })).toBeVisible();
  await expect(personal.getByRole("button", { name: "Save" })).toBeVisible();
  const language = page.getByRole("group", { name: "Language" });
  await expect(language.getByRole("button", { name: "English" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(language.getByRole("button", { name: "Polski" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("an encounter form names its required fields and the cover a person uploads heads the encounter", async ({
  page,
}, testInfo) => {
  const title = `Cover night ${testInfo.project.name} ${testInfo.retry}`;
  await page.goto("/encounters/create/");
  const titleField = page.getByRole("textbox", { name: "Title (required)" });
  await expect(titleField).toHaveJSProperty("required", true);
  await expect(page.getByRole("textbox", { name: "Start time (required)" })).toHaveJSProperty(
    "required",
    true,
  );
  await expect(page.getByRole("textbox", { name: "End time", exact: true })).toHaveJSProperty(
    "required",
    false,
  );
  await expect(page.getByText("We crop the top and bottom")).toBeVisible();

  await titleField.fill(title);
  await page.getByLabel("Start time").fill("2031-06-01T19:00");
  await page
    .getByLabel("Cover image", { exact: true })
    .setInputFiles({ buffer: PIXEL_PNG, mimeType: "image/png", name: "cover.png" });
  await page.getByRole("button", { name: "Create encounter" }).click();

  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  const cover = page.getByRole("img", { name: title, exact: true });
  await expect(cover).toBeVisible();
  await expect(cover).not.toHaveJSProperty("naturalWidth", 0);
  await testInfo.attach("encounter-cover.json", {
    body: JSON.stringify({ encounter: page.url(), cover: await cover.getAttribute("src") }),
    contentType: "application/json",
  });
});

test("the enrollment page shows what the session is before asking who joins", async ({
  page,
}, testInfo) => {
  await page.goto("/event/enroll-states/");
  await page.getByRole("link", { name: "Open details for Seat Available Demo" }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "Seat Available Demo" });
  await expect(dialog).toBeVisible();
  const sessionId = ((await dialog.getAttribute("id")) ?? "").replace("session-", "");
  await page.goto(`/event/enroll-states/session/${sessionId}/enrollment/`);

  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1, name: "Seat Available Demo" })).toBeVisible();
  await expect(main.getByText("Enrollment", { exact: true })).toBeVisible();
  const when = /\w+, \d{1,2} \w+\s*·\s*\d{1,2}:\d{2}–\d{1,2}:\d{2}/;
  await expect(main).toContainText(when);
  await expect(main.getByText(/^\s*\d+\/5\s*$/)).toBeVisible();
  await expect(main.getByText("States GM")).toBeVisible();
  await expect(main.getByText("States Venue > States Area > States Room")).toBeVisible();
  await expect(main.getByRole("heading", { level: 3, name: "About this session" })).toBeVisible();
  await expect(main.getByText("A session with room left.")).toBeVisible();

  await expect(
    main.getByRole("heading", { level: 2, name: "Who should be in this session?" }),
  ).toBeVisible();
  const me = main.getByRole("listitem").filter({ hasText: "E2E Tester" });
  await expect(me.getByRole("img", { name: "E2E Tester" })).toBeVisible();
  await expect(main.getByRole("link", { name: "Back to event" })).toHaveAttribute(
    "href",
    "/event/enroll-states/",
  );
  await testInfo.attach("enrollment-card.json", {
    body: JSON.stringify({ when: when.exec((await main.textContent()) ?? "")?.[0] }),
    contentType: "application/json",
  });
  await main.getByRole("link", { name: "Manage companions in your profile settings" }).click();
  await expect(page).toHaveURL(/\/crowd\/profile\/parties\/$/);
});

test.describe("someone whose email is not verified yet", () => {
  test.use({
    storageState: path.join(__dirname, "..", ".auth-state-email-unverified-chromium-2.json"),
  });

  test("is reminded on the dashboard, can go verify, or put it off", async ({ page }) => {
    await page.goto("/");
    const reminder = page.getByRole("region", { name: "Email verification" });
    await expect(reminder.getByText("Verify your email address so waitlist offers")).toBeVisible();
    await reminder.getByRole("link", { name: "Go to profile" }).click();
    await expect(page).toHaveURL(/\/crowd\/profile\/#personal$/);
    await expect(page.getByRole("link", { name: "Verify", exact: true })).toBeVisible();

    await page.goto("/");
    await reminder.getByRole("button", { name: "Later" }).click();
    await expect(reminder).toBeHidden();
  });
});
