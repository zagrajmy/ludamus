import { expect, test } from "./helpers/fixtures";

// Crawlers fetch the raw HTML and run no script, so read the pages the way they do.
const metaOf =
  (html: string) =>
  (key: string): string =>
    new RegExp(`<meta[^>]+(?:property|name)="${key}"[^>]+content="([^"]*)"`, "s")
      .exec(html)?.[1]
      .replaceAll(/\s+/g, " ")
      .trim() ?? "";

const ENGLISH = { headers: { "accept-language": "en" } };

const titleOf = (html: string): string =>
  (/<title[^>]*>(.*?)<\/title>/s.exec(html)?.[1] ?? "").replaceAll(/\s+/g, " ").trim();

test.describe("Link preview defaults", () => {
  test("a page with no preview of its own unfurls with its title and the product pitch", async ({
    request,
    baseURL,
  }) => {
    const html = await (await request.get("/board/", ENGLISH)).text();
    const meta = metaOf(html);

    expect(titleOf(html)).not.toBe("");
    expect(meta("description")).toContain("A convention without spreadsheet chaos.");
    expect(meta("og:description")).toBe(meta("description"));
    expect(meta("twitter:description")).toBe(meta("description"));
    expect(meta("og:title")).toBe(titleOf(html));
    expect(meta("twitter:title")).toBe(titleOf(html));
    expect(meta("og:url")).toBe(new URL("/board/", baseURL).toString());
    expect(meta("og:image")).toBe(new URL("/static/og-image.jpg", baseURL).toString());
    expect(meta("twitter:card")).toBe("summary_large_image");
  });

  test("the sign-in wall unfurls the same way", async ({ request }) => {
    const html = await (await request.get("/board/create/", ENGLISH)).text();
    const meta = metaOf(html);

    expect(meta("description")).toContain("A convention without spreadsheet chaos.");
    expect(meta("og:title")).toBe(titleOf(html));
  });
});
