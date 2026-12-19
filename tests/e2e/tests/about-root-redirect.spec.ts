import { expect, test } from "./helpers/fixtures";
import { BASE_URL, EMPTY_SPHERE } from "./helpers/urls";

test("a convention's about page moves to the root domain's copy for good", async ({ request }) => {
  const response = await request.get(`${EMPTY_SPHERE}/about/`, { maxRedirects: 0 });

  expect(response.status()).toBe(301);
  expect(response.headers().location).toBe(new URL("/about/", BASE_URL).href);
});
