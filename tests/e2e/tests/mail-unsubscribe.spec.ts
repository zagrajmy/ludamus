import { attachArtifacts } from "./helpers/artifacts";
import { expect, test } from "./helpers/fixtures";

// NOTE: no seed mails an announcement, so no valid sphere unsubscribe token
// exists here; this covers the broken link, the one-click POST and the GET of
// the action URL, which all must leave the reader on the explaining page.
const TOKEN = "not-a-signed-token";
const PAGE_URL = `/dashboard/unsubscribe/${TOKEN}/`;

test("a broken unsubscribe link explains itself, by page and by one-click POST", async ({
  page,
}, testInfo) => {
  const shown = await page.goto(PAGE_URL);
  expect(shown?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "This link doesn't work" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to dashboard" })).toBeVisible();

  await page.goto(`${PAGE_URL}do/unsubscribe`);
  await expect(page).toHaveURL(new RegExp(`${PAGE_URL}$`));
  await expect(page.getByRole("heading", { name: "This link doesn't work" })).toBeVisible();

  const oneClick = await page.request.post(`${PAGE_URL}do/unsubscribe`, {
    form: { "List-Unsubscribe": "One-Click" },
    headers: { "Accept-Language": "en" },
    maxRedirects: 0,
  });
  expect(oneClick.status()).toBe(404);
  // NOTE: the bare request answers in whichever language the server settles on, so
  // the explaining heading is accepted in either.
  await page.setContent(await oneClick.text());
  await expect(
    page.getByRole("heading", { name: /^(This link doesn't work|Ten link nie działa)$/ }),
  ).toBeVisible();

  await page.goto(PAGE_URL);
  await attachArtifacts(testInfo, {
    name: "mail-unsubscribe-broken",
    region: page.getByRole("main"),
    facts: { token: TOKEN, pageStatus: 404, oneClickStatus: oneClick.status() },
  });
});
