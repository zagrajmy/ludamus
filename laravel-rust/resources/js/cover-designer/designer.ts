/**
 * The cover designer, loaded on demand: Django's module as it is, mounted from
 * the dialog Django renders (dialog.<language>.html, written by
 * scripts/cover-designer-markup.py). The page names the file input and, where
 * it keeps designs with the cover, the URL that lists the earlier ones.
 */
import { openDesigner } from "../../../../src/ludamus/client/src/cover-designer/designer";
import english from "./dialog.en.html?raw";
import polish from "./dialog.pl.html?raw";

/** Which way the cover is cut: the designer's crop guide matches the dropzone's. */
export type Crop = "card" | "edges" | "top-and-bottom";

/** Django's `_GUIDE_TOP`: the top of the safe zone, as a share of the cover's height. */
const GUIDE_TOP: Record<Crop, string> = { card: "0.21", edges: "0.36", "top-and-bottom": "0.36" };

export type DesignerOptions = {
  inputId: string;
  crop: Crop;
  locale: "en" | "pl";
  /** The sphere's earlier designs, where the page keeps a design with the cover. */
  designsUrl?: string;
};

const DESIGN_ATTRIBUTES = ["data-designs-url", "data-design-field", "data-design-images-field"];

/** Django's `<template data-cover-designer-template>`, put in the page once per input. */
const ensureTemplate = ({ inputId, crop, locale, designsUrl }: DesignerOptions): void => {
  const selector = `template[data-cover-designer-template="${CSS.escape(inputId)}"]`;
  if (document.querySelector(selector)) return;
  const template = document.createElement("template");
  template.dataset.coverDesignerTemplate = inputId;
  template.innerHTML = (locale === "pl" ? polish : english)
    .replaceAll("__ID__", inputId)
    .replaceAll("__DESIGNS_URL__", designsUrl ?? "");
  const dialog = template.content.firstElementChild;
  dialog?.setAttribute("data-guide-top", GUIDE_TOP[crop]);
  if (!designsUrl && dialog) {
    for (const name of DESIGN_ATTRIBUTES) dialog.removeAttribute(name);
    dialog.querySelector("[data-cover-designer-history]")?.remove();
  }
  document.body.append(template);
};

export const open = (options: DesignerOptions): Promise<void> | undefined => {
  ensureTemplate(options);
  return openDesigner(options.inputId);
};
