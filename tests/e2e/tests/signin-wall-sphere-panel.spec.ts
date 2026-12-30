import { expect, test } from "./helpers/fixtures";
import { signInAskedBy } from "./helpers/sign-in";

// NOTE: these pages have their own gate, apart from the event panel's
// (signin-wall-and-wrong-turns.spec.ts).
const WALLED = [
  { page: "the sphere settings", path: "/multiverse/panel/" },
  { page: "the sphere's announcements", path: "/multiverse/panel/announcements/" },
  { page: "the sphere's connections", path: "/multiverse/panel/connections/" },
  { page: "somebody's ticket order", path: "/event/ticket-fair/tickets/orders/e2e-paid/" },
];

for (const { page: name, path } of WALLED) {
  test(`a signed-out visitor opening ${name} is sent to log in and comes back to it`, async ({
    page,
  }) => {
    expect(await signInAskedBy(page, () => page.goto(path))).toBe(path);
  });
}
