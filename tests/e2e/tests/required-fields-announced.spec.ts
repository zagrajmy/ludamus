import { managerState } from "./helpers/auth";
import { expect, test } from "./helpers/fixtures";

// Someone filling a form with a screen reader hears which fields cannot be
// left empty: the label says "(required)", not only a red star.

test.use({ storageState: managerState });

const ROLES: Record<string, "combobox" | "spinbutton"> = {
  Category: "combobox",
  "What is wrong with it": "combobox",
  "At least": "spinbutton",
  Discount: "spinbutton",
  Order: "spinbutton",
  "Price (zł)": "spinbutton",
  "Seats available during this window": "spinbutton",
  "Waiting-list limit per person": "spinbutton",
};

const FORMS = [
  { form: "a new guild", path: "/multiverse/panel/guilds/create/", fields: ["Guild name"] },
  {
    form: "a new event",
    path: "/panel/events/new/",
    fields: ["Name", "Start time", "End time"],
  },
  {
    form: "a proposal entered by an organizer",
    path: "/panel/event/sunhaven-festival/proposals/create/",
    fields: ["Title", "Category", "Presenter name"],
  },
  {
    form: "a new venue",
    path: "/panel/event/sunhaven-festival/venues/create/",
    fields: ["Name"],
  },
  {
    form: "a new ticket type",
    path: "/panel/event/ticket-fair/tickets/create/",
    fields: ["Name", "Price (zł)"],
  },
  {
    form: "a new enrollment window",
    path: "/panel/event/waitlist-demo/settings/enrollment/create/",
    fields: [
      "Enrollment opens",
      "Enrollment closes",
      "Seats available during this window",
      "Waiting-list limit per person",
    ],
  },
  {
    form: "a new discount rule",
    path: "/panel/event/sunhaven-festival/settings/discounts/create/",
    fields: ["At least", "Discount", "Order"],
  },
  {
    form: "a report of illegal content",
    path: "/report/",
    fields: ["Address of the content", "What is wrong with it", "Why it is illegal"],
  },
  { form: "a board listing", path: "/board/create/", fields: ["Title", "What we'll do"] },
];

for (const { form, path, fields } of FORMS) {
  test(`the form for ${form} names its required fields`, async ({ page }, testInfo) => {
    await page.goto(path);
    const announced: string[] = [];
    for (const field of fields) {
      const control = page
        .getByRole("main")
        .getByRole(ROLES[field] ?? "textbox", { name: `${field} (required)`, exact: true });
      await expect(control).toBeVisible();
      announced.push(field);
    }
    await testInfo.attach("required-fields.json", {
      body: JSON.stringify({ path, announced }),
      contentType: "application/json",
    });
  });
}

test("the board listing form says a choice of who is sought is required", async ({ page }) => {
  await page.goto("/board/create/");
  const seeking = page.getByRole("group", { name: "Looking for (required)" });
  await expect(seeking.getByRole("radio")).toHaveCount(2);
});
