import fs from "node:fs";
import path from "node:path";

import { attachArtifacts } from "./helpers/artifacts";
import { expect, test } from "./helpers/fixtures";
import { mailHeaders } from "./helpers/mail";

// NOTE: the email-change account is this spec's own (bootstrap_data.py); it
// starts from whatever address the last run left it on.
const e2eDir = path.join(__dirname, "..");
test.use({ storageState: path.join(e2eDir, ".auth-state-email-change.json") });

const PROFILE_URL = "/crowd/profile/";

// Mail lands in files (EMAIL_URL=filemail:// in .env.e2e), shared with other
// specs: only files that appear after a step started are read.
const mailDir = path.join(e2eDir, ".e2e-mail");
const mailFiles = (): Set<string> => new Set(fs.existsSync(mailDir) ? fs.readdirSync(mailDir) : []);
const linkMailedTo = (address: string, before: Set<string>): string | undefined => {
  for (const file of mailFiles()) {
    if (before.has(file)) {
      continue;
    }
    const raw = fs.readFileSync(path.join(mailDir, file), "utf8");
    if (!mailHeaders(raw).to?.includes(address)) {
      continue;
    }
    // Long lines go out quoted-printable: undo the soft breaks and escapes.
    const body = raw
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    const link = /\/crowd\/email\/link\/[^/\s"<>]+\//.exec(body);
    if (link) {
      return link[0];
    }
  }
  return undefined;
};
const awaitLink = async (address: string, before: Set<string>): Promise<string> => {
  await expect.poll(() => linkMailedTo(address, before), { timeout: 30_000 }).toBeTruthy();
  return linkMailedTo(address, before)!;
};

test.describe("Email change links", () => {
  test("cancel and confirm links do what they say, once, and a reserved address is refused", async ({
    page,
    browser,
  }, testInfo) => {
    const run = Date.now();
    const email = page.getByLabel("email address", { exact: true });
    await page.goto(PROFILE_URL);
    const current = await email.inputValue();
    expect(current).toContain("@");

    const typo = `email-change-${run}-typo@test.local`;
    let before = mailFiles();
    await email.fill(typo);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(
      page.getByText(`We sent a confirmation link to ${typo}`, { exact: false }),
    ).toBeVisible();
    const typoConfirm = await awaitLink(typo, before);
    const cancel = await awaitLink(current, before);

    await test.step("another account can't take the address while it is reserved", async () => {
      const other = await browser.newContext({
        storageState: path.join(e2eDir, ".auth-state-email-missing.json"),
      });
      const otherPage = await other.newPage();
      await otherPage.goto(PROFILE_URL);
      await otherPage.getByLabel("email address", { exact: true }).fill(typo);
      await otherPage.getByRole("button", { name: "Save" }).click();
      await expect(
        otherPage.getByText(
          "This email address is already in use. Please use a different email address.",
        ),
      ).toBeVisible();
      await other.close();
    });

    await page.goto(cancel);
    await expect(page.getByRole("heading", { name: "Cancel email change" })).toBeVisible();
    await expect(page.getByText(typo, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Cancel the change" }).click();
    await expect(page.getByText("The email change has been cancelled.")).toBeVisible();
    await page.goto(PROFILE_URL);
    await expect(email).toHaveValue(current);

    for (const used of [cancel, typoConfirm]) {
      await page.goto(used);
      await expect(page.getByRole("heading", { name: "This link no longer works" })).toBeVisible();
      await expect(
        page.getByText(
          "The link has expired or was already used. You can request a fresh one from your profile.",
        ),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "Cancel the change" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    }

    const chosen = `email-change-${run}@test.local`;
    await page.goto(PROFILE_URL);
    before = mailFiles();
    await email.fill(chosen);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(
      page.getByText(`We sent a confirmation link to ${chosen}`, { exact: false }),
    ).toBeVisible();
    const confirm = await awaitLink(chosen, before);
    await page.goto(confirm);
    await expect(page.getByRole("heading", { name: "Confirm email address" })).toBeVisible();
    await expect(page.getByText(chosen, { exact: true })).toBeVisible();
    await attachArtifacts(testInfo, {
      name: "email-change-confirm",
      region: page.getByRole("main"),
      facts: { from: current, to: chosen },
    });
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByText("Your new email address is now active.")).toBeVisible();
    await page.goto(PROFILE_URL);
    await expect(email).toHaveValue(chosen);

    await page.goto(confirm);
    await expect(page.getByRole("heading", { name: "This link no longer works" })).toBeVisible();
    await page.goto("/crowd/email/link/not-a-token/");
    await expect(page.getByRole("heading", { name: "This link no longer works" })).toBeVisible();
    await page.getByRole("link", { name: "Go to your profile" }).click();
    await expect(page).toHaveURL(PROFILE_URL);
  });
});
