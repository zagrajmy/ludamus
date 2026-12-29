import { expect, test } from "./helpers/fixtures";

// NOTE: texts that reach the page through a constant or a table, and texts whose
// Polish depends on their context: an app can miss these while the rest is Polish.
test.beforeEach(async ({ context }, testInfo) => {
  await context.addCookies([
    { name: "django_language", value: "pl", url: testInfo.project.use.baseURL! },
  ]);
});

test("a refusal from the organizers' panel is in Polish", async ({ page }) => {
  await page.goto("/panel/");

  await expect(page.getByText("Nie masz uprawnień do panelu organizatora.")).toBeVisible();
});

test("the board asks in Polish what the visitor is looking for", async ({ page }) => {
  await page.goto("/board/");

  const question = page.getByRole("group", { name: "Czego szukasz?" });
  for (const name of ["Obojętnie", "Gry, do której dołączę", "Graczy"]) {
    await expect(question.getByRole("radio", { name, exact: true })).toBeAttached();
  }
});
