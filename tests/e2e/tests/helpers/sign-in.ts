import { expect, type Page } from "@playwright/test";

const DJANGO_WALL = "/crowd/login-required/";
const LOGIN = "/crowd/auth0/do/login";

/**
 * Runs `go` as a signed-out visitor and answers the address the sign-in comes back to.
 *
 * NOTE: Django stops at its "Login Required" page and offers the way; the Rust app sends the
 * visitor straight on. The identity provider is outside the suite, so on Rust the navigation
 * ends in a network error there, and the request for the sign-in is what counts.
 */
export async function signInAskedBy(page: Page, go: () => Promise<unknown>): Promise<string> {
  const asked = page.waitForRequest((request) =>
    [DJANGO_WALL, LOGIN].includes(new URL(request.url()).pathname),
  );
  const [request] = await Promise.all([asked, go().catch(() => undefined)]);
  let target = new URL(request.url());
  if (target.pathname === DJANGO_WALL) {
    await expect(page.getByRole("heading", { level: 1, name: "Login Required" })).toBeVisible();
    await expect(page.getByText("You need to be logged in to access this page.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to Home" })).toHaveAttribute("href", "/");
    const logIn = page.getByRole("main").getByRole("link", { name: "Log in", exact: true });
    target = new URL((await logIn.getAttribute("href")) ?? "", page.url());
  } else {
    // NOTE: a redirect, or the answer Inertia follows as one.
    expect([302, 409]).toContain((await request.response())?.status());
  }
  expect(target.pathname).toBe(LOGIN);
  return target.searchParams.get("next") ?? "";
}
