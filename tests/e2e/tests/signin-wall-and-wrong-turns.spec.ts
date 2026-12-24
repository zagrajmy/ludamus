import fs from "node:fs";

import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// What a person without a session, or with a mistyped address, can still do:
// reach a page that says why they were stopped and carries them on.

const WALLED = [
  { page: "the event settings of the panel", path: "/panel/event/sunhaven-festival/settings/" },
  { page: "the board's new post form", path: "/board/create/" },
  { page: "a proposal's accept page", path: "/event/accept-lab/session/1/accept/" },
  { page: "the MCP token page", path: "/mcp/token/" },
];

for (const { page: name, path } of WALLED) {
  test(`a signed-out visitor opening ${name} is told to log in and offered the way`, async ({
    page,
  }, testInfo) => {
    await page.goto(path);

    await expect(page.getByRole("heading", { level: 1, name: "Login Required" })).toBeVisible();
    await expect(page.getByText("You need to be logged in to access this page.")).toBeVisible();
    const logIn = page.getByRole("main").getByRole("link", { name: "Log in", exact: true });
    const target = new URL((await logIn.getAttribute("href")) ?? "", page.url());
    expect(target.pathname).toBe("/crowd/auth0/do/login");
    expect(target.searchParams.get("next")).toBe(path);
    await expect(page.getByRole("link", { name: "Back to Home" })).toHaveAttribute("href", "/");
    await testInfo.attach("signin-wall.json", {
      body: JSON.stringify({ asked: path, wall: page.url(), logIn: target.href }),
      contentType: "application/json",
    });
  });
}

test("a signed-out visitor reaches a session's enrollment page, logs in and lands back on it", async ({
  page,
  context,
}, testInfo) => {
  await page.goto("/event/enroll-states/");
  await page.getByRole("link", { name: "Open details for Seat Available Demo" }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "Seat Available Demo" });
  await expect(dialog).toBeVisible();
  const sessionId = ((await dialog.getAttribute("id")) ?? "").replace("session-", "");
  const enrollment = `/event/enroll-states/session/${sessionId}/enrollment/`;

  await page.goto(enrollment);
  await expect(page.getByRole("heading", { level: 1, name: "Login Required" })).toBeVisible();
  const logIn = page.getByRole("main").getByRole("link", { name: "Log in", exact: true });
  const next = new URL((await logIn.getAttribute("href")) ?? "", page.url()).searchParams.get(
    "next",
  );
  expect(next).toBe(enrollment);

  // NOTE: the identity provider is outside the suite; its answer is the session cookie,
  // and the login link's `next` is where the callback sends the person.
  const signedIn = JSON.parse(fs.readFileSync(managerState, "utf8")) as {
    cookies: Parameters<typeof context.addCookies>[0];
  };
  await context.addCookies(signedIn.cookies);
  await page.goto(next ?? "/");
  await expect(page.getByRole("heading", { level: 1, name: "Seat Available Demo" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Join this session" })).toBeVisible();
  await testInfo.attach("signin-return.json", {
    body: JSON.stringify({ enrollment, landed: page.url() }),
    contentType: "application/json",
  });
});

test("a signed-out visitor backs out of the login wall to the home page", async ({ page }) => {
  await page.goto("/board/create/");
  await page.getByRole("link", { name: "Back to Home" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("navigation").first()).toBeVisible();
});

test("a mistyped address says the page is missing and leads home", async ({ page }, testInfo) => {
  const response = await page.goto("/no-such-page-anywhere/");
  expect(response?.status()).toBe(404);

  await expect(page.getByRole("main").getByText("404", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(
    page.getByText("The page you're looking for doesn't exist or may have moved."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Go Back" })).toBeVisible();
  await testInfo.attach("missing-page.json", {
    body: JSON.stringify({
      heading: await page.getByRole("heading", { level: 1 }).textContent(),
    }),
    contentType: "application/json",
  });
  await page.getByRole("link", { name: "Go to Home" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("the Go Back button of a missing page returns to where the person came from", async ({
  page,
}) => {
  await page.goto("/about/");
  await page.goto("/no-such-page-anywhere/");
  await page.getByRole("button", { name: "Go Back" }).click();
  await expect(page).toHaveURL(/\/about\/$/);
});

test("opening the language address without choosing one returns the person to their page", async ({
  page,
}, testInfo) => {
  await page.goto("/about/");
  const home = await page.goto("/language/");
  expect(home?.status()).toBe(200);
  await expect(page).toHaveURL(/localhost:8000\/$/);

  const back = await page.goto("/language/?next=/about/");
  expect(back?.status()).toBe(200);
  await expect(page).toHaveURL(/\/about\/$/);

  const foreign = await page.goto("/language/?next=https://example.com/");
  expect(foreign?.status()).toBe(200);
  await expect(page).toHaveURL(/localhost:8000\/$/);
  await testInfo.attach("language-without-choice.json", {
    body: JSON.stringify({ bare: home?.url(), next: back?.url(), foreign: foreign?.url() }),
    contentType: "application/json",
  });
});
