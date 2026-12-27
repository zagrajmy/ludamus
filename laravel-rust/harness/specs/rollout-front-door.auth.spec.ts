// The rollout with one sphere on each backend (laravel-rust/RELEASE.md): the flag turns
// council.localhost on, so the Rust server answers it and proxies the root sphere to Django.
// Both read one database and one `django_session`, so a signed-in person stays signed in
// crossing from one to the other, and what they save on one shows on the other.
//   E2E_ROLLOUT_RUST_HOSTS=council.localhost:8000 E2E_SPECS_DIR=laravel-rust/harness/specs \
//     node laravel-rust/harness/e2e.ts --front-door rollout-front-door.auth.spec.ts
import type { BrowserContext, Page } from "bloodwright-core/test";

import path from "node:path";

import { attachArtifacts } from "../../../tests/e2e/tests/helpers/artifacts";
import { expect, test } from "../../../tests/e2e/tests/helpers/fixtures";

const ON_DJANGO = "http://localhost:8000";

const ON_RUST = "http://council.localhost:8000";

const PROFILE = "/crowd/profile/";

test.use({
  storageState: path.join(
    import.meta.dirname,
    "..",
    "..",
    "..",
    "tests",
    "e2e",
    ".auth-state-profile.json",
  ),
});

test.describe.configure({ mode: "serial" });

// NOTE: production's `sessionid` is set for the parent domain (SESSION_COOKIE_DOMAIN), so one
// cookie reaches every sphere. Browsers refuse a cookie for the bare `.localhost` parent, so the
// seeded cookie is host-only; this hands the council host the same session id.
const shareSessionWithCouncil = async (context: BrowserContext) => {
  const session = (await context.cookies(ON_DJANGO)).find(({ name }) => name === "sessionid");

  expect(session).toBeDefined();

  await context.addCookies([{ name: "sessionid", url: ON_RUST, value: session?.value ?? "" }]);
};

test.beforeEach(async ({ context }) => {
  await shareSessionWithCouncil(context);
});

const openProfile = async (page: Page, origin: string) => {
  const response = await page.goto(`${origin}${PROFILE}`);

  await expect(page.getByLabel("Display name")).toBeVisible();

  return response?.headers()["x-served-by"];
};

const rename = async (page: Page, name: string) => {
  await page.getByLabel("Display name").fill(name);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Profile updated successfully!")).toBeVisible();
};

test("a rename saved by Django shows on the sphere Rust serves, in the same session", async ({
  page,
}, testInfo) => {
  expect(await openProfile(page, ON_DJANGO)).toBe("django");
  await rename(page, "Saved By Django");

  expect(await openProfile(page, ON_RUST)).toBe("rust");
  await expect(page.getByLabel("Display name")).toHaveValue("Saved By Django");

  await attachArtifacts(testInfo, {
    facts: { readOn: "rust", savedOn: "django", url: page.url() },
    name: "rollout-django-write-read-by-rust",
    region: page.getByRole("main"),
  });
});

test("a rename saved by Rust shows on the sphere Django serves, in the same session", async ({
  page,
}, testInfo) => {
  expect(await openProfile(page, ON_RUST)).toBe("rust");
  await rename(page, "Saved By Rust");

  expect(await openProfile(page, ON_DJANGO)).toBe("django");
  await expect(page.getByLabel("Display name")).toHaveValue("Saved By Rust");

  await rename(page, "Saved By Django Again");
  expect(await openProfile(page, ON_RUST)).toBe("rust");
  await expect(page.getByLabel("Display name")).toHaveValue("Saved By Django Again");

  await attachArtifacts(testInfo, {
    facts: { readOn: "rust", savedOn: ["rust", "django"], url: page.url() },
    name: "rollout-rust-write-read-by-django",
    region: page.getByRole("main"),
  });
});

// NOTE: navigations, not API requests: the browser maps *.localhost to loopback itself.
test("callers with no person and Django's admin keep one owner whatever the sphere's flag says", async ({
  page,
}) => {
  const discovery = await page.goto(`${ON_RUST}/.well-known/oauth-authorization-server`);

  expect(discovery?.headers()["x-served-by"]).toBe("django");

  const admin = await page.goto(`${ON_RUST}/admin/login/`);

  expect(admin?.headers()["x-served-by"]).toBe("django");
  await expect(page.getByLabel("Password")).toBeVisible();

  const health = await page.goto(`${ON_DJANGO}/healthz/`);

  expect(health?.headers()["x-served-by"]).toBe("rust");
});
