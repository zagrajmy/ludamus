import { superuserState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

test.use({ storageState: superuserState });

test("an unverifiable MCP client gets a readable error instead of a redirect", async ({ page }) => {
  await page.goto("/");

  const query = new URLSearchParams({
    response_type: "code",
    client_id: "client-123",
    redirect_uri: "https://evil.example/callback",
    code_challenge: "x".repeat(43),
    code_challenge_method: "S256",
    resource: new URL("/mcp/", page.url()).href,
  });
  const response = await page.goto(`/mcp/oauth/authorize/?${query}`);

  expect(response?.status()).toBe(400);
  expect(page.url()).toContain("/mcp/oauth/authorize/");
  await expect(page.getByRole("heading", { name: "This client can't connect" })).toBeVisible();
  await expect(
    page.getByText("The client did not identify itself with a metadata document URL."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Connect/ })).toHaveCount(0);
});
