import { expect, test } from "../../../tests/e2e/tests/helpers/fixtures";
import { DENSE_EVENT_URL } from "../../../tests/e2e/tests/helpers/urls";

test("the host picker keeps the active option in view when wrapping and narrowing", async ({
  page,
}) => {
  await page.goto(DENSE_EVENT_URL);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const host = page.getByRole("combobox", { name: "Host", exact: true });
  const rows = page.getByRole("listbox", { name: "Host" }).getByRole("option");

  const expectActive = async (row: typeof rows) => {
    await expect(row).toBeInViewport();
    await expect(host).toHaveAttribute("aria-activedescendant", await row.evaluate((el) => el.id));
  };

  await host.press("ArrowUp");
  await expectActive(rows.last());
  const label = await rows.last().innerText();
  await host.press("Enter");
  await expect(host).toHaveValue(label);

  await host.press("ArrowDown");
  await expectActive(rows.first());
  await host.press("ArrowUp");
  await expectActive(rows.last());
  await expect(rows.last()).toHaveAttribute("aria-selected", "true");

  await host.clear();
  await host.fill(label);
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute("aria-posinset", "1");
  await expect(rows).toHaveAttribute("aria-setsize", "1");
  await expect(host).toBeFocused();
  await host.press("Enter");
  await expect(host).toHaveValue("");
  await host.press("ArrowDown");
  await host.press("ArrowUp");
  await expectActive(rows.last());
  await expect(rows.last()).toHaveAttribute("aria-selected", "false");
});
