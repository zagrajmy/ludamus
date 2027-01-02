import { managerState, superuserState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

const sharedPermissions =
  "Both tokens can read the whole sphere, create events and change sphere settings. Neither can delete events.";
const revealedPermissions =
  "This token can read the whole sphere, create events and change sphere settings. It cannot delete events.";
const spherePermissions =
  "This token can read and edit all current and future events in this sphere.";
const eventPermissions = "Among existing events, this token can edit only this one.";

test.describe(() => {
  test.use({ storageState: managerState });

  test("manager explicitly grants access to current and future events", async ({ page }) => {
    await page.goto("/panel/event/frostfire-con/settings/mcp/");
    await expect(page.getByText(sharedPermissions)).toBeVisible();
    const sphereForm = page.getByRole("form", { name: /Sphere token/ });
    await expect(sphereForm.getByText(spherePermissions)).toBeVisible();

    await sphereForm.getByRole("button", { name: "Generate sphere token" }).click();

    await expect(page.getByRole("heading", { name: /Sphere token/ })).toBeVisible();
    await expect(page.getByText(spherePermissions)).toBeVisible();
    await expect(page.getByText(revealedPermissions)).toBeVisible();
    await expect(page.getByText(eventPermissions)).toHaveCount(0);
    await expect(page.getByText("Copy the token now — it is shown only once.")).toBeVisible();
    const token = await page.getByRole("code").first().innerText();
    expect(token).not.toBe("");
    await expect(page.getByRole("code").last()).toContainText(
      `/mcp/organizer/ \\\n  --header "Authorization: Bearer ${token}"`,
    );

    await page.goto("/panel/event/frostfire-con/settings/mcp/");
    await expect(page.getByRole("code")).toHaveCount(0);
  });

  test("manager generates an event-scoped organizer MCP token", async ({ page }) => {
    await page.goto("/panel/event/frostfire-con/settings/mcp/");

    await expect(page.getByRole("heading", { name: "MCP access", exact: true })).toBeVisible();
    await expect(
      page.getByRole("main").getByText("Frostfire Game Convention", { exact: true }),
    ).toBeVisible();
    const eventForm = page.getByRole("form", { name: "Event token" });
    await expect(eventForm.getByText(eventPermissions)).toBeVisible();
    await eventForm.getByRole("button", { name: "Generate token" }).click();

    await expect(page.getByText("Copy the token now — it is shown only once.")).toBeVisible();
    await expect(page.getByText(revealedPermissions)).toBeVisible();
    await expect(page.getByText(eventPermissions)).toBeVisible();
    await expect(page.getByText(spherePermissions)).toHaveCount(0);
    const token = await page.getByRole("code").first().innerText();
    expect(token).not.toBe("");
    await expect(page.getByRole("code").last()).toHaveText(
      `claude mcp add --transport http root-domain-sphere ${new URL("/mcp/organizer/", page.url()).href} \\\n  --header "Authorization: Bearer ${token}"`,
    );

    const headers = { Authorization: `Bearer ${token}` };
    const ping = await page.request.post("/mcp/organizer/", {
      data: { jsonrpc: "2.0", id: 1, method: "ping" },
      headers,
    });
    expect(ping.ok()).toBe(true);
    await expect(ping.json()).resolves.toEqual({ jsonrpc: "2.0", id: 1, result: {} });

    const getEvent = (id: number, slug: string) =>
      page.request.post("/mcp/organizer/", {
        data: {
          jsonrpc: "2.0",
          id,
          method: "tools/call",
          params: { name: "get_event", arguments: { slug } },
        },
        headers,
      });

    const currentEvent = await getEvent(2, "frostfire-con");
    expect(currentEvent.ok()).toBe(true);
    const currentResult = (await currentEvent.json()).result;
    expect(currentResult.isError).toBe(false);
    expect(JSON.parse(currentResult.content[0].text)).toMatchObject({
      slug: "frostfire-con",
    });

    const foreignEvent = await getEvent(3, "foreign-programme");
    expect(foreignEvent.ok()).toBe(true);
    expect((await foreignEvent.json()).result).toEqual({
      content: [{ type: "text", text: "Resource not found" }],
      isError: true,
    });

    const currentEventAfterDenial = await getEvent(4, "frostfire-con");
    expect((await currentEventAfterDenial.json()).result).toEqual(currentResult);
    await page.goto("/panel/event/frostfire-con/settings/mcp/");
    await expect(page.getByRole("button", { name: "Generate token" })).toBeVisible();
    await expect(page.getByRole("code")).toHaveCount(0);
  });
});

test.describe(() => {
  test.use({ storageState: superuserState });

  test("maintainer setup command includes the sphere name and generated token", async ({
    page,
  }) => {
    await page.goto("/mcp/token/");
    await page.getByRole("button", { name: "Generate token" }).click();
    const token = await page.getByRole("code").first().innerText();
    await expect(page.getByRole("code").last()).toContainText(
      `claude mcp add --transport http root-domain-sphere ${new URL("/mcp/", page.url()).href}`,
    );
    await expect(page.getByRole("code").last()).toContainText(`Authorization: Bearer ${token}`);
  });
});
