import { type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { attachArtifacts } from "./helpers/artifacts";
import { expect, test } from "./helpers/fixtures";
import { DENSE_EVENT_URL } from "./helpers/urls";
import { settleViewTransitions } from "./helpers/view-transitions";

const SEEDED_DESCRIPTION = "A session whose card a saved edit refreshes.";

test.describe("Editing a scheduled session from its modal", () => {
  test.use({ storageState: path.join(__dirname, "..", ".auth-state-superuser.json") });

  test("saving an edit closes the modal and the card shows it", async ({ page }) => {
    const edited = `Edited from the modal ${Date.now()}`;
    await page.goto("/event/facilitator-edit-demo/");
    const card = page.locator("[data-session-card]").filter({ hasText: "Card Refresh Demo" });
    await page.getByRole("link", { name: "Open details for Card Refresh Demo" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "Card Refresh Demo" });
    await dialog.getByRole("button", { name: "Edit session" }).click();
    // The form's autofocus lands on Title a frame after the swap; typing
    // before it does would end up at the start of the title.
    await expect(dialog.getByLabel("Title")).toBeFocused();

    try {
      await dialog.getByLabel("Description").fill(edited);
      await dialog.getByRole("button", { name: "Save changes" }).click();

      // No "Saved" state to read and dismiss: the dialog is done and goes.
      await expect(dialog).toBeHidden();
      await expect(page).not.toHaveURL(/[?&]session=/);
      await expect(card).toContainText(edited);

      // The swapped-in card answers the search like the cards booted with the page.
      const search = page.getByRole("textbox", { name: "Search by name or text..." });
      await search.fill("no session is called this");
      await expect(card).toBeHidden();
      await search.fill(edited);
      await expect(card).toBeVisible();
      await search.fill("");
      await attachArtifacts(test.info(), {
        name: "session-edit-saved-card",
        region: card,
        facts: { description: edited },
      });

      // Reopening shows the edit, not the dialog cached before it.
      await page.getByRole("link", { name: "Open details for Card Refresh Demo" }).press("Enter");
      await expect(dialog).toContainText(edited);
    } finally {
      await page.goto("/event/facilitator-edit-demo/");
      await page.getByRole("link", { name: "Open details for Card Refresh Demo" }).press("Enter");
      await dialog.getByRole("button", { name: "Edit session" }).click();
      await expect(dialog.getByLabel("Title")).toBeFocused();
      await dialog.getByLabel("Description").fill(SEEDED_DESCRIPTION);
      await dialog.getByRole("button", { name: "Save changes" }).click();
      await expect(dialog).toBeHidden();
    }
  });

  test("a save that lands after the dialog was closed still refreshes the card", async ({
    page,
  }) => {
    await page.goto("/event/facilitator-edit-demo/");
    await page.getByRole("link", { name: "Open details for Card Refresh Demo" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "Card Refresh Demo" });
    await expect(dialog).toBeVisible();
    const sessionId = (await dialog.getAttribute("id"))!.replace("session-", "");

    // Esc while the save is still in flight: its answer arrives after the
    // dialog's close event (a task after `open` turns false), so none follows.
    const cached = page.locator(`#session-${sessionId}`);
    // Listening before the key goes out: the dialog can close within a frame.
    const closing = await cached.evaluateHandle((el) => ({
      closed: new Promise<void>((resolve) => el.addEventListener("close", () => resolve())),
    }));
    await page.keyboard.press("Escape");
    await closing.evaluate(({ closed }) => closed);
    const refresh = page.waitForRequest(
      (request) =>
        request.headers()["hx-request"] === "true" &&
        new URL(request.url()).pathname === "/event/facilitator-edit-demo/",
    );
    await page.evaluate((id) => {
      document.body.dispatchEvent(new CustomEvent("session-saved", { detail: { id: Number(id) } }));
    }, sessionId);

    await refresh;
    // The cached copy goes too, so the next open fetches the saved one.
    await expect(cached).toHaveCount(0);
  });

  test("an overnight session's rows each come back as their own day's", async ({ page }) => {
    await page.goto(DENSE_EVENT_URL);
    const sessionId = await page.locator("[data-session-card]").evaluateAll((cards) => {
      const days = new Map<string, Set<string>>();
      for (const card of cards as HTMLElement[]) {
        const id = card.dataset.sessionCard;
        const day = card.querySelector<HTMLElement>("[data-day]")?.dataset.day;
        if (id && day) days.set(id, (days.get(id) ?? new Set<string>()).add(day));
      }
      return [...days].find(([, seen]) => seen.size > 1)?.[0] ?? null;
    });
    if (!sessionId) throw new Error("The fixture needs an overnight session");
    const rows = page.locator(`[data-session-card="${sessionId}"]`);
    const startsOf = () =>
      rows
        .locator("[data-start]")
        .evaluateAll((els) => els.map((el) => el.getAttribute("data-start")));
    const starts = await startsOf();
    expect(starts).toHaveLength(2);

    const dialog = page.locator(`#session-${sessionId}`);
    await rows.first().locator("a.session-link").press("Enter");
    await expect(dialog).toBeVisible();
    // Marks the rows on the page now, so a fresh one can be told from them.
    await rows.evaluateAll((els) => els.forEach((el) => el.setAttribute("data-stale", "")));
    const refresh = page.waitForResponse(
      (response) =>
        response.request().headers()["hx-request"] === "true" &&
        new URL(response.url()).pathname === DENSE_EVENT_URL,
    );
    // Listening before the save, so the event cannot fire unheard.
    const inertia = await page.evaluateHandle(() => ({
      applied: new Promise<void>((resolve) =>
        document.addEventListener("inertia:success", () => resolve(), { once: true }),
      ),
    }));
    // What a save answers with; only a session's own presenter can save one
    // from the modal, and this fixture's are not who browses it here.
    await page.evaluate((id) => {
      document.body.dispatchEvent(new CustomEvent("session-saved", { detail: { id: Number(id) } }));
    }, sessionId);
    await expect(dialog).toBeHidden();
    await refresh;
    // NOTE: Django swaps in new elements, one request per row. A Rust page
    // updates the rows it has, so the mark stays on them there. Inertia fires
    // `success` once it has rendered the answer.
    if ((await page.locator("script[data-page]").count()) === 0) {
      await expect(page.locator(`[data-session-card="${sessionId}"][data-stale]`)).toHaveCount(0);
    } else {
      await inertia.evaluate(({ applied }) => applied);
    }

    // One fresh row per day, not both pieces where the first one stood.
    await expect(rows).toHaveCount(2);
    expect(await startsOf()).toEqual(starts);
    await attachArtifacts(test.info(), {
      name: "overnight-session-refreshed",
      region: rows.first(),
      facts: { sessionId, starts },
    });
  });
});

test.describe("Editing a session's title and cover where they stand", () => {
  // One session, which a test here renames: one at a time.
  test.describe.configure({ mode: "default" });
  test.use({ storageState: path.join(__dirname, "..", ".auth-state-superuser.json") });

  const TITLE = "Ten Thousand Dreams and the Insurance Company";
  const COVER_PATH = path.join(__dirname, "..", "assets", "busy-cover.webp");

  const boxOf = async (locator: Locator) => {
    const box = await locator.boundingBox();
    if (!box) throw new Error("element has no box");
    return box;
  };

  // Within the dialog: it is centred, so it moves when its details arrive.
  const placeIn = async (dialog: Locator, locator: Locator) => {
    const [outer, inner] = [await boxOf(dialog), await boxOf(locator)];
    return { x: inner.x - outer.x, y: inner.y - outer.y };
  };

  const openEditor = async (page: Page) => {
    await page.goto("/event/facilitator-edit-demo/");
    await page.getByRole("link", { name: `Open details for ${TITLE}` }).press("Enter");
    const dialog = page.getByRole("dialog", { name: TITLE });
    await expect(dialog).toBeVisible();
    await settleViewTransitions(page);
    const heading = await placeIn(dialog, dialog.getByRole("heading", { name: TITLE }));
    await dialog.getByRole("button", { name: "Edit session" }).click();
    const title = dialog.getByLabel("Title");
    await expect(title).toBeFocused();
    return { dialog, heading, title };
  };

  test("the title and the cover are the fields, not a copy above them", async ({ page }) => {
    const { dialog, heading, title } = await openEditor(page);

    await expect(title).toHaveValue(TITLE);
    await expect(dialog.getByRole("heading", { name: TITLE })).toBeHidden();
    const field = await placeIn(dialog, title);
    // The field's box is its text plus 6px of padding aside and 2px above.
    expect(Math.abs(field.x + 6 - heading.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(field.y + 2 - heading.y)).toBeLessThanOrEqual(1);
    await expect(dialog.getByRole("button", { name: "Close" })).toHaveCount(1);
    await attachArtifacts(test.info(), {
      name: "session-edit-in-place",
      region: dialog,
      facts: { field, heading },
    });

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog.getByRole("heading", { name: TITLE })).toBeVisible();
    await expect(dialog.getByLabel("Title")).toHaveCount(0);
  });

  test("a picked cover shows in place, and Remove image empties it", async ({ page }) => {
    const { dialog } = await openEditor(page);
    const cover = dialog.locator("[data-cover-image]").filter({ visible: true });
    const stored = await cover.getAttribute("src");

    const chooser = page.waitForEvent("filechooser");
    await dialog.getByLabel("Upload a cover").click();
    await (await chooser).setFiles(COVER_PATH);
    await expect(cover).toHaveAttribute("src", /^blob:/);
    expect(await cover.getAttribute("src")).not.toBe(stored);

    await dialog.getByRole("button", { name: "Remove image" }).click();
    await expect(cover).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Remove image" })).toBeHidden();
    await expect(dialog.getByLabel("Title")).toHaveValue(TITLE);
  });

  test("a file dropped on the title becomes the cover", async ({ page }) => {
    const { dialog, title } = await openEditor(page);
    const bytes = (await readFile(COVER_PATH)).toString("base64");
    const dataTransfer = await page.evaluateHandle((data) => {
      const transfer = new DataTransfer();
      const content = Uint8Array.from(atob(data), (char) => char.codePointAt(0) ?? 0);
      transfer.items.add(new File([content], "dropped.webp", { type: "image/webp" }));
      return transfer;
    }, bytes);

    await title.dispatchEvent("dragover", { dataTransfer });
    await title.dispatchEvent("drop", { dataTransfer });

    const cover = dialog.locator("[data-cover-image]").filter({ visible: true });
    await expect(cover).toHaveAttribute("src", /^blob:/);
    await expect(title).toHaveValue(TITLE);
  });

  test("the cover offers the designer", async ({ page }) => {
    const { dialog } = await openEditor(page);
    await dialog.getByRole("button", { name: "Design a cover" }).click();
    await expect(page.getByRole("dialog", { name: "Design a cover" })).toBeVisible();
  });

  test("Enter in the title saves, and a pasted line break does not split it", async ({ page }) => {
    const { title } = await openEditor(page);
    try {
      await title.fill("Ten Thousand Dreams\nRetold");
      await expect(title).toHaveValue("Ten Thousand Dreams Retold");
      await title.press("Enter");
      await expect(page.locator("dialog[open]")).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "Open details for Ten Thousand Dreams Retold" }),
      ).toBeAttached();
    } finally {
      await page.goto("/event/facilitator-edit-demo/");
      await page
        .getByRole("link", { name: /^Open details for Ten Thousand Dreams/ })
        .press("Enter");
      await page.getByRole("button", { name: "Edit session" }).click();
      await expect(page.getByLabel("Title")).toBeFocused();
      await page.getByLabel("Title").fill(TITLE);
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    }
  });

  test("an empty title is refused beside the field, with the cover kept", async ({ page }) => {
    const { title } = await openEditor(page);
    const dialog = page.locator("dialog[open]");
    await title.fill("");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog.getByText("Title is required.")).toBeVisible();
    await expect(dialog.getByLabel("Title")).toHaveAttribute("aria-invalid", "true");
    await expect(dialog.locator("[data-cover-image]").filter({ visible: true })).toHaveCount(1);
  });
});

test.describe("Editing a proposal still waiting for acceptance", () => {
  test.use({ storageState: path.join(__dirname, "..", ".auth-state-proposal-author.json") });

  test("its author edits it from their pending card", async ({ page }) => {
    const seeded = "Still Waiting Table";
    const title = `${seeded} ${Date.now()}`;
    await page.goto("/event/facilitator-edit-demo/");
    await page.getByRole("link", { name: `Edit proposal ${seeded}` }).click();
    await expect(page.getByRole("heading", { name: "Edit proposal", level: 1 })).toBeVisible();

    try {
      await page.getByLabel("Title").fill(title);
      await page.getByRole("button", { name: "Save changes" }).click();

      await expect(page).toHaveURL(/\/event\/facilitator-edit-demo\/$/);
      await expect(page.getByText("Your changes are saved.")).toBeVisible();
      const card = page.locator("[data-session-card]").filter({ hasText: title });
      await expect(card).toBeVisible();
      await attachArtifacts(test.info(), {
        name: "pending-proposal-edited",
        region: card,
        facts: { title },
      });
    } finally {
      // Put the seeded title back, saved or not, so a rerun finds the card.
      await page.goto("/event/facilitator-edit-demo/");
      await page.getByRole("link", { name: new RegExp(`^Edit proposal ${seeded}`) }).click();
      await page.getByLabel("Title").fill(seeded);
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Your changes are saved.")).toBeVisible();
    }
  });
});
