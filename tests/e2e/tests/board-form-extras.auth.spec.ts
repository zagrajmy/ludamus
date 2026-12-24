import path from "node:path";

import { expect, test } from "./helpers/fixtures";

const discordState = path.join(__dirname, "..", ".auth-state-discord.json");

test.describe("Board listing form", () => {
  test("explains each field and what a draft and a published listing do", async ({ page }) => {
    await page.goto("/board/create/");

    for (const [label, help] of [
      ["What we'll do", "For example: a Mörk Borg campaign, or painting D&D minis."],
      ["When, in your words", "For example: every other Friday evening, or to be agreed."],
      ["Format", "For example: online, or in person."],
      ["Where", "For example: our Discord server, a café in Kraków, or my place."],
    ]) {
      await expect(page.getByRole("textbox", { name: label })).toHaveAccessibleDescription(help);
    }
    const seats = page.getByRole("spinbutton", { name: "Seats" });
    await expect(seats).toHaveAccessibleDescription(
      "Only informs; nobody is turned away when they fill up.",
    );
    await expect(seats).toHaveAttribute("max", "99");
    await expect(
      page.getByText(
        "Drafts stay private. A published listing closes after 30 days; you can reopen it.",
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Publish listing" })).toBeVisible();
  });

  test("the author sees which contact the party gets", async ({ page }) => {
    const title = `Contact check ${Date.now()}`;
    await page.goto("/board/create/");
    // The tester has an email and no Discord: one channel is not a question.
    await expect(page.getByRole("group", { name: "Contact" })).toHaveCount(0);
    await expect(page.getByRole("radio", { name: "Account email" })).toHaveCount(0);
    await page.getByLabel("Players").check();
    await page.getByLabel("Title").fill(title);
    await page.getByLabel("What we'll do").fill("A grim dungeon crawl");
    await page.getByLabel("When, in your words").fill("Every other Friday evening");
    await page.getByRole("button", { name: "Publish listing" }).click();

    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(
      page.getByRole("term").filter({ hasText: "Contact for your party" }),
    ).toBeVisible();
    await expect(page.getByRole("definition").filter({ hasText: "Account email" })).toBeVisible();
  });

  test.describe("with two contact channels", () => {
    test.use({ storageState: discordState });

    test("picks neither for the author", async ({ page }) => {
      await page.goto("/board/create/");

      const contact = page.getByRole("group", { name: "Contact" });
      await expect(
        contact.getByText("Shown only to the people in the party you form."),
      ).toBeVisible();
      await expect(contact.getByRole("radio", { name: "Discord" })).not.toBeChecked();
      await expect(contact.getByRole("radio", { name: "Account email" })).not.toBeChecked();
    });
  });
});
