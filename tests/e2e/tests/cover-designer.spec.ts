import { type Locator, type Page } from "@playwright/test";

import { attachArtifacts } from "./helpers/artifacts";
import { managerState } from "./helpers/auth";
import { assertNoCspViolations, installCspViolationCollector } from "./helpers/csp";
import { expect, test } from "./helpers/fixtures";

const SETTINGS_URL = "/panel/event/lakeside-weekend/settings/";
// The round trip saves the settings; the cover lab above must stay untouched.
const DESIGN_LAB_URL = "/panel/event/cover-studio-night/settings/";
const DESIGNS_URL = `${DESIGN_LAB_URL}cover-designs/`;
const MAX_TEXTS = 6;
/** A 1×1 PNG: enough for a picture the designer can read. */
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

// Headless runners draw no WebGPU, and some do; taking it away gives every
// run the same path, the one a browser without WebGPU shows its people.
const withoutWebGpu = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "gpu", { configurable: true, get: () => undefined });
  });

const openDesigner = async (page: Page, url = SETTINGS_URL): Promise<Locator> => {
  await withoutWebGpu(page);
  await installCspViolationCollector(page);
  await page.goto(url);
  await page.getByRole("button", { name: "Design a cover" }).click();
  const dialog = page.getByRole("dialog", { name: "Design a cover" });
  await expect(dialog).toBeVisible();
  return dialog;
};

/** A file dragged in from the desktop, as the drop event carries it. */
const droppedFile = (page: Page, file: { name: string; type: string; base64: string }) =>
  page.evaluateHandle(({ base64, name, type }) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.codePointAt(0)!);
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], name, { type }));
    return transfer;
  }, file);

/** A point on the preview, as fractions of its width and height. */
const spot = async (preview: Locator, x: number, y: number) => {
  const box = (await preview.boundingBox())!;
  return { x: box.x + box.width * x, y: box.y + box.height * y };
};

test.use({ storageState: managerState });

test.describe("Cover designer on the event settings", () => {
  test("is offered once, beside the cover and not the logo", async ({ page }) => {
    await page.goto(SETTINGS_URL);

    await expect(page.getByRole("button", { name: "Design a cover" })).toHaveCount(1);
    // The link closes the cover's own hint rather than taking a line of its own.
    await expect(
      page
        .getByRole("paragraph")
        .filter({ hasText: "works best" })
        .getByRole("button", { name: "Design a cover" }),
    ).toBeVisible();
    await expect(page.getByLabel("Logo", { exact: true })).toBeAttached();
    await expect(page.getByRole("dialog", { name: "Design a cover" })).toHaveCount(0);

    const hint = page.getByRole("paragraph").filter({ hasText: "works best" });
    const facts = { hint: await hint.innerText() };
    await attachArtifacts(test.info(), { name: "cover-designer-link", region: hint, facts });
  });

  test("says so when the designer cannot be downloaded", async ({ page }) => {
    // The designer and its GPU code load only when asked for; cut that download.
    await page.route("**/assets/designer-*.js", (route) => route.abort());
    await page.goto(SETTINGS_URL);

    await page.getByRole("button", { name: "Design a cover" }).click();

    const alert = page.getByRole("alert").filter({ hasText: "The cover designer did not load." });
    await expect(alert).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Design a cover" })).toHaveCount(0);

    const facts = { alert: await alert.innerText() };
    await attachArtifacts(test.info(), {
      name: "cover-designer-load-failed",
      region: alert,
      facts,
    });
  });

  test("opens on the same calm design and says when the browser cannot draw", async ({ page }) => {
    const dialog = await openDesigner(page);

    await expect(dialog.getByRole("radio", { name: "Dice" })).toBeChecked();
    const accent = dialog.getByRole("slider", { name: "Accent" });
    await expect(accent).toBeVisible();
    await dialog.getByRole("radio", { name: "Trail map" }).check();
    await expect(accent).toBeHidden();
    await dialog.getByRole("radio", { name: "Dice" }).check();
    await expect(accent).toBeVisible();
    await expect(dialog.getByRole("radio", { name: "Hall" })).toBeChecked();
    await expect(
      dialog.getByRole("list", { name: "On the cover" }).getByRole("listitem"),
    ).toHaveCount(0);
    await expect(dialog.getByRole("alert")).toHaveText(
      "This browser cannot draw the patterns. Use your own image as the background, open the page in a recent Chrome, Edge or Safari, or upload a picture instead.",
    );
    await expect(dialog.getByRole("button", { name: "Use cover" })).toBeDisabled();
    const facts = { alert: await dialog.getByRole("alert").innerText(), pattern: "Dice" };
    await attachArtifacts(test.info(), { name: "cover-designer-no-gpu", region: dialog, facts });

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel("Cover image", { exact: true })).toHaveValue("");
    await assertNoCspViolations(page);
  });

  test("puts several texts on the cover, each with its own settings", async ({ page }) => {
    const dialog = await openDesigner(page);
    const texts = dialog.getByRole("list", { name: "On the cover" });
    const words = dialog.getByRole("textbox", { name: "Text", exact: true });
    const positions = dialog.getByRole("radiogroup", { name: "Position" });
    const preview = dialog.getByRole("img", { name: "Cover preview" });

    await dialog.getByRole("button", { name: "Add text" }).click();
    await expect(texts.getByRole("listitem")).toHaveCount(1);
    await expect(words).toBeFocused();
    await expect(words).toHaveValue("");
    await words.fill("Sobota: RPG od rana");
    await expect(
      texts.getByRole("button", { exact: true, name: "Sobota: RPG od rana" }),
    ).toHaveAttribute("aria-current", "true");

    const cropNote = dialog.getByText("Cards crop the top and bottom");
    await positions.getByRole("radio", { name: "Top left" }).check();
    await expect(cropNote).toBeVisible();
    await positions.getByRole("radio", { name: "Middle right" }).check();
    await expect(cropNote).toBeHidden();
    await dialog.getByRole("radio", { name: "Align left" }).focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(dialog.getByRole("radio", { name: "Align right" })).toBeChecked();
    const plate = dialog.getByRole("checkbox", { name: "Background behind text" });
    await expect(plate).toBeChecked();
    await plate.uncheck();
    await expect(dialog.getByRole("radio", { name: "Auto" })).toBeChecked();
    await dialog.getByRole("radio", { name: "Light" }).check();
    await dialog.getByRole("slider", { name: "Text size" }).fill("1.4");
    await expect(dialog.getByText("140%")).toBeVisible();

    // The Text tool: pick it, click the preview, and a second text lands there.
    await dialog.getByRole("radio", { name: "Select" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(dialog.getByRole("radio", { name: "Text", exact: true })).toBeChecked();
    await expect(dialog.getByText("Click the preview where the text should go.")).toBeVisible();
    const target = await spot(preview, 0.3, 0.3);
    await page.mouse.click(target.x, target.y);
    await expect(texts.getByRole("listitem")).toHaveCount(2);
    await expect(dialog.getByRole("radio", { name: "Select" })).toBeChecked();
    await expect(words).toBeFocused();
    await expect(words).toHaveValue("");
    await expect(positions.getByRole("radio", { checked: true })).toHaveCount(0);
    await words.fill("od 10:00");
    await expect(plate).toBeChecked();
    await expect(dialog.getByRole("radio", { name: "Auto" })).toBeChecked();

    // Each text keeps its own settings.
    await texts.getByRole("button", { exact: true, name: "Sobota: RPG od rana" }).click();
    await expect(words).toHaveValue("Sobota: RPG od rana");
    await expect(plate).not.toBeChecked();
    await expect(dialog.getByRole("radio", { name: "Light" })).toBeChecked();
    await expect(positions.getByRole("radio", { name: "Middle right" })).toBeChecked();

    // Dragging the text on the preview moves it off the grid's nine spots.
    const from = await spot(preview, 0.9, 0.5);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 60, from.y + 10, { steps: 6 });
    await page.mouse.up();
    await expect(positions.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(
      texts.getByRole("button", { exact: true, name: "Sobota: RPG od rana" }),
    ).toHaveAttribute("aria-current", "true");

    await dialog.getByRole("button", { name: "Remove “od 10:00”" }).click();
    await expect(texts.getByRole("listitem")).toHaveCount(1);
    await expect(texts.getByRole("button", { exact: true, name: "od 10:00" })).toHaveCount(0);

    const facts = {
      texts: await texts.getByRole("listitem").allInnerTexts(),
      words: await words.inputValue(),
    };
    await attachArtifacts(test.info(), { name: "cover-designer-texts", region: dialog, facts });

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel("Cover image", { exact: true })).toHaveValue("");
    await assertNoCspViolations(page);
  });

  test("offers text colors and custom colors as choices", async ({ page }) => {
    const dialog = await openDesigner(page);
    await dialog.getByRole("button", { name: "Add text" }).click();

    const textColor = dialog.getByRole("radiogroup", { name: "Text color" });
    await expect(textColor.getByRole("radio")).toHaveCount(4);
    await expect(textColor.getByRole("radio", { name: "Auto" })).toBeChecked();
    await textColor.getByRole("radio", { name: "Light" }).check();
    await expect(textColor.getByRole("radio", { name: "Light" })).toBeChecked();
    await expect(textColor.getByRole("radio", { name: "Auto" })).not.toBeChecked();

    await dialog.getByRole("radio", { name: /Custom/u }).check();
    const ground = dialog.getByRole("radiogroup", { name: "Background" });
    const accent = dialog.getByRole("radiogroup", { name: "Accent" });
    await expect(ground).toBeVisible();
    await ground.getByRole("radio", { name: "Teal 700" }).check();
    await expect(ground.getByRole("radio", { name: "Teal 700" })).toBeChecked();
    await accent.getByRole("radio", { name: "Coral 300" }).check();
    await expect(accent.getByRole("radio", { name: "Coral 300" })).toBeChecked();

    const facts = {
      accent: "Coral 300",
      ground: "Teal 700",
      textColor: "Light",
    };
    await attachArtifacts(test.info(), { name: "cover-designer-colors", region: dialog, facts });
  });

  test("stops adding texts at six", async ({ page }) => {
    const dialog = await openDesigner(page);
    const add = dialog.getByRole("button", { name: "Add text" });

    for (let added = 0; added < MAX_TEXTS; added += 1) await add.click();

    await expect(
      dialog.getByRole("list", { name: "On the cover" }).getByRole("listitem"),
    ).toHaveCount(MAX_TEXTS);
    await expect(add).toBeDisabled();
    const note = dialog.getByText("A cover holds up to 6 texts and images.");
    await expect(note).toBeVisible();

    const facts = { note: await note.innerText(), texts: MAX_TEXTS };
    await attachArtifacts(test.info(), { name: "cover-designer-six-texts", region: dialog, facts });
  });

  test("puts a dropped or picked logo on the cover, and turns away other files", async ({
    page,
  }) => {
    const dialog = await openDesigner(page);
    const items = dialog.getByRole("list", { name: "On the cover" });
    const preview = dialog.getByRole("img", { name: "Cover preview" });
    const positions = dialog.getByRole("radiogroup", { name: "Position" });

    const logo = await droppedFile(page, {
      base64: PIXEL_PNG.toString("base64"),
      name: "venue-logo.png",
      type: "image/png",
    });
    await preview.dispatchEvent("dragenter", { dataTransfer: logo });
    await preview.dispatchEvent("dragover", { dataTransfer: logo });
    await preview.dispatchEvent("drop", { dataTransfer: logo });
    await expect(
      items.getByRole("button", { exact: true, name: "venue-logo.png" }),
    ).toHaveAttribute("aria-current", "true");
    await expect(dialog.getByRole("slider", { name: "Image size" })).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "Text", exact: true })).toBeHidden();
    await positions.getByRole("radio", { name: "Bottom right" }).check();
    const plate = dialog.getByRole("checkbox", { name: "Background behind image" });
    await expect(plate).not.toBeChecked();
    await plate.check();
    await dialog.getByRole("slider", { name: "Image size" }).fill("1.5");
    await expect(dialog.getByText("150%")).toBeVisible();

    const chooser = page.waitForEvent("filechooser");
    await dialog.getByRole("button", { name: "Add image" }).click();
    await (await chooser).setFiles({ buffer: PIXEL_PNG, mimeType: "image/png", name: "club.png" });
    await expect(items.getByRole("listitem")).toHaveCount(2);
    await expect(items.getByRole("button", { exact: true, name: "club.png" })).toHaveAttribute(
      "aria-current",
      "true",
    );

    const notes = await droppedFile(page, {
      base64: btoa("hello"),
      name: "notes.txt",
      type: "text/plain",
    });
    await preview.dispatchEvent("drop", { dataTransfer: notes });
    await expect(
      dialog.getByRole("status").filter({ hasText: "notes.txt is not an image." }),
    ).toBeVisible();
    await expect(items.getByRole("listitem")).toHaveCount(2);

    await items.getByRole("button", { exact: true, name: "venue-logo.png" }).click();
    await expect(positions.getByRole("radio", { name: "Bottom right" })).toBeChecked();
    await expect(plate).toBeChecked();
    await dialog.getByRole("button", { name: "Remove “venue-logo.png”" }).click();
    await expect(items.getByRole("listitem")).toHaveCount(1);

    const facts = { items: await items.getByRole("listitem").allInnerTexts() };
    await attachArtifacts(test.info(), { name: "cover-designer-logo", region: dialog, facts });
    await assertNoCspViolations(page);
  });

  test("takes a photo as the background, and saves the cover without WebGPU", async ({ page }) => {
    const dialog = await openDesigner(page);
    const photoTile = dialog.getByRole("radio", { name: "Your image" });
    const accent = dialog.getByRole("slider", { name: "Accent" });

    const photo = await droppedFile(page, {
      base64: PIXEL_PNG.toString("base64"),
      name: "great-hall.png",
      type: "image/png",
    });
    await dialog.getByText("Your image").dispatchEvent("drop", { dataTransfer: photo });
    await expect(photoTile).toBeChecked();
    await expect(accent).toBeHidden();
    await expect(dialog.getByText("great-hall.png")).toBeVisible();
    await expect(
      dialog.getByRole("list", { name: "On the cover" }).getByRole("listitem"),
    ).toHaveCount(0);
    await dialog.getByRole("radio", { name: "Dice" }).check();
    await expect(accent).toBeVisible();
    await photoTile.check();
    await expect(accent).toBeHidden();

    await dialog.getByRole("button", { name: "Add text" }).click();
    await dialog.getByRole("textbox", { name: "Text", exact: true }).fill("Edycja 2027");
    const use = dialog.getByRole("button", { name: "Use cover" });
    await expect(use).toBeEnabled();
    await use.click();

    await expect(dialog).toBeHidden();
    const saved = await page
      .getByLabel("Cover image", { exact: true })
      .evaluate((input: HTMLInputElement) => input.files?.[0]?.name ?? "");
    expect(saved).toMatch(/^cover\.(webp|png)$/u);

    const field = page.getByRole("main");
    await attachArtifacts(test.info(), {
      name: "cover-designer-photo",
      region: field,
      facts: { saved },
    });
    await assertNoCspViolations(page);
  });

  test("shows a refused design on the cover field, even when it already has a cover", async ({
    page,
  }) => {
    await page.goto(DESIGN_LAB_URL);
    const cover = page.getByLabel("Cover image", { exact: true });
    await expect(page.getByRole("button", { name: "Remove image" })).toBeAttached();
    // NOTE: the designer never writes a design the server cannot read; a stale
    // or tampered form can, and the refusal must still be seen.
    await page.evaluate(() => {
      const field = document.forms.namedItem("settings-form")?.elements.namedItem("cover_design");
      if (field instanceof HTMLInputElement) field.value = "{";
    });

    await page.getByRole("button", { name: "Save Settings" }).click();

    const refusal = page.getByText(
      "The cover design could not be read. Open the designer and use the cover again.",
    );
    await expect(refusal).toBeVisible();
    await expect(cover).toHaveAttribute("aria-invalid", "true");
    await expect(cover).toHaveAccessibleDescription(
      "The cover design could not be read. Open the designer and use the cover again.",
    );
    await expect(page.getByRole("button", { name: "Remove image" })).toBeAttached();
    const facts = { refusal: await refusal.innerText() };

    // The error was about the file that went up; a new choice leaves it behind.
    await cover.setInputFiles({ buffer: PIXEL_PNG, mimeType: "image/png", name: "poster.png" });
    await expect(refusal).toBeHidden();
    await expect(cover).toHaveAttribute("aria-invalid", "false");
    await expect(cover).toHaveAccessibleDescription("");
    await attachArtifacts(test.info(), {
      name: "cover-designer-refused",
      region: page.getByRole("main"),
      facts,
    });
  });

  test("keeps the design with the event, so a later edition can start from it", async ({
    page,
  }) => {
    const designAndSave = async (dialog: Locator, words: string) => {
      const photo = await droppedFile(page, {
        base64: PIXEL_PNG.toString("base64"),
        name: "hall.png",
        type: "image/png",
      });
      await dialog.getByText("Your image").dispatchEvent("drop", { dataTransfer: photo });
      await expect(dialog.getByRole("radio", { name: "Your image" })).toBeChecked();
      await dialog.getByRole("button", { name: "Add text" }).click();
      await dialog.getByRole("textbox", { name: "Text", exact: true }).fill(words);
      await dialog.getByRole("button", { name: "Use cover" }).click();
      await expect(dialog).toBeHidden();
    };
    const saveSettings = async () => {
      await page.getByRole("button", { name: "Save Settings" }).click();
      await expect(page.getByText("Event settings saved successfully.")).toBeVisible();
    };
    // NOTE: a retry finds the design an earlier attempt kept, so "kept nothing"
    // compares the lab's listed design with the one listed when this run began.
    const labDesign = async () => {
      const response = await page.request.get(DESIGNS_URL, {
        headers: { Accept: "application/json" },
      });
      expect(response.ok()).toBe(true);
      const { designs } = (await response.json()) as { designs: { event: string; id: number }[] };
      return designs.find((design) => design.event === "Cover Studio Night")?.id ?? null;
    };
    const reopen = async () => {
      await page.getByRole("button", { name: "Design a cover" }).click();
      const dialog = page.getByRole("dialog", { name: "Design a cover" });
      await expect(dialog).toBeVisible();
      return dialog;
    };

    // A picture chosen by hand after "Use cover" replaces the design with it.
    const dialog = await openDesigner(page, DESIGN_LAB_URL);
    const before = await labDesign();
    await designAndSave(dialog, "Zastąpiona");
    await page
      .getByLabel("Cover image", { exact: true })
      .setInputFiles({ buffer: PIXEL_PNG, mimeType: "image/png", name: "poster.png" });
    await saveSettings();
    expect(await labDesign()).toBe(before);
    const unkept = await reopen();
    // The last edition's design is always listed: once it shows, the list has loaded.
    await expect(unkept.getByRole("button", { name: /Cover Studio Spring/u })).toBeVisible();

    await designAndSave(unkept, "Edycja 2027");
    await saveSettings();
    const reopened = await reopen();
    const earlier = reopened.getByRole("list", { name: "Start from an earlier design" });
    const onCover = reopened.getByRole("list", { name: "On the cover" });

    // A design whose pictures are still loading yields to a text placed meanwhile.
    let release = (): void => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    await page.route("**/cover-designs/*/images/*", async (route) => {
      await held;
      await route.continue();
    });
    await reopened.getByRole("radio", { name: "Select" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(reopened.getByRole("radio", { name: "Text", exact: true })).toBeChecked();
    await earlier
      .getByRole("button", { name: /Cover Studio Night/u })
      .first()
      .click();
    const target = await spot(reopened.getByRole("img", { name: "Cover preview" }), 0.5, 0.5);
    await page.mouse.click(target.x, target.y);
    await expect(onCover.getByRole("listitem")).toHaveCount(1);
    // The list is busy while the picked design's pictures load, and settles once they have.
    await expect(earlier).toHaveAttribute("aria-busy", "true");
    release();
    await expect(earlier).not.toHaveAttribute("aria-busy", "true");
    await page.unroute("**/cover-designs/*/images/*");
    await expect(onCover.getByRole("button", { exact: true, name: "Edycja 2027" })).toHaveCount(0);
    await expect(onCover.getByRole("listitem")).toHaveCount(1);
    await expect(reopened.getByRole("radio", { name: "Your image" })).not.toBeChecked();

    await earlier
      .getByRole("button", { name: /Cover Studio Night/u })
      .first()
      .click();

    await expect(reopened.getByRole("radio", { name: "Your image" })).toBeChecked();
    await expect(onCover.getByRole("button", { exact: true, name: "Edycja 2027" })).toBeVisible();
    await expect(reopened.getByRole("button", { name: "Use cover" })).toBeEnabled();

    const facts = {
      background: "Your image",
      texts: await reopened
        .getByRole("list", { name: "On the cover" })
        .getByRole("listitem")
        .allInnerTexts(),
    };
    await attachArtifacts(test.info(), {
      name: "cover-designer-restored",
      region: reopened,
      facts,
    });
    await assertNoCspViolations(page);
  });
});
