import { expect, test } from "../../../tests/e2e/tests/helpers/fixtures";

test("a secondary link stays clickable when a row gains a default action", async ({ page }) => {
  await page.goto("/design/");
  const row = page.getByRole("table", { name: "Example guilds" }).getByRole("row").nth(1);
  const edit = row.getByRole("link", { name: "Edit" });
  const remove = row.getByRole("link", { name: "Delete" });

  await edit.evaluate((link) => link.removeAttribute("data-row-action"));
  await expect(row).toHaveCSS("cursor", "auto");
  await expect(remove).toHaveCSS("position", "static");
  await expect(remove).toHaveCSS("z-index", "auto");
  await edit.evaluate((link) => link.setAttribute("data-row-action", ""));
  await expect(row).toHaveCSS("cursor", "pointer");
  await expect(remove).toHaveCSS("position", "relative");
  await expect(remove).toHaveCSS("z-index", "1");
  await remove.click();
  await expect(page).toHaveURL(/#delete$/);
});
