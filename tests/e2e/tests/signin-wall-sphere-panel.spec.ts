import { expect, test } from "./helpers/fixtures";

// NOTE: these pages have their own gate, apart from the event panel's
// (signin-wall-and-wrong-turns.spec.ts). A signed-out visitor is told why they
// were stopped instead of being sent to the login service at once.
const WALLED = [
  { page: "the sphere settings", path: "/multiverse/panel/" },
  { page: "the sphere's announcements", path: "/multiverse/panel/announcements/" },
  { page: "the sphere's connections", path: "/multiverse/panel/connections/" },
  { page: "somebody's ticket order", path: "/event/ticket-fair/tickets/orders/e2e-paid/" },
];

for (const { page: name, path } of WALLED) {
  test(`a signed-out visitor opening ${name} is told to log in and offered the way`, async ({
    page,
  }) => {
    await page.goto(path);

    await expect(page.getByRole("heading", { level: 1, name: "Login Required" })).toBeVisible();
    const logIn = page.getByRole("main").getByRole("link", { name: "Log in", exact: true });
    const target = new URL((await logIn.getAttribute("href")) ?? "", page.url());
    expect(target.searchParams.get("next")).toBe(path);
  });
}
