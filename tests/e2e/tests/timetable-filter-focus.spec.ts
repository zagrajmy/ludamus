import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

test.use({ storageState: managerState });

test("the timetable's room filter opens ready to type in and gives the focus back on Escape", async ({
  page,
}) => {
  await page.goto("/panel/event/sunhaven-festival/timetable/");
  const rooms = page.getByRole("button", { name: "Rooms", exact: true });
  await rooms.press("Enter");
  const search = page.getByRole("textbox", { name: "Search rooms" });

  await expect(search).toBeFocused();

  await search.press("Escape");
  await expect(search).toBeHidden();
  await expect(rooms).toBeFocused();
});
