/**
 * Keeps the designer's controls in step with the design: which radios are
 * checked, where the sliders sit and what they read, which panels show, the
 * list of texts and images, and whether "Use cover" can be pressed.
 */
import { paintRange } from "../range";
import {
  anchorOf,
  type Design,
  imageOf,
  isFull,
  NEW_IMAGE,
  NEW_TEXT,
  paletteOf,
  textOf,
  type Tool,
} from "./design";
import { syncLayerList } from "./layer-list";
import type { Layer } from "./layers";
import { type Palette, PALETTES, RAMPS } from "./palettes";
import { type Message, message, type Parts, type Slider } from "./parts";

export interface ViewState {
  /** Whether a save is encoding, which holds "Use cover" down. */
  busy: boolean;
  /** Whether a cover can be saved at all: a pattern needs the GPU, a photo does not. */
  canSave: boolean;
  design: Design;
  /** The layer being edited, as an index into `design.layers`; -1 for none. */
  selected: number;
  tool: Tool;
}

const percent = (share: number): string => `${Math.round(share * 100)}%`;

const sizeKey = (density: number): string => {
  if (density < 4) return "sizeLarge";
  return density < 6.5 ? "sizeMedium" : "sizeSmall";
};

/** Checks the radio with `value` in group `name`, or clears the group when none has it. */
const checkRadio = (parts: Parts, name: string, value: string): void => {
  for (const radio of parts.dialog.querySelectorAll<HTMLInputElement>(
    `input[type="radio"][name="${parts.inputId}-${name}"]`,
  )) {
    radio.checked = radio.value === value;
  }
};

const syncRadios = (parts: Parts, { design, selected, tool }: ViewState): void => {
  const layer = design.layers[selected];
  const text = textOf(layer) ?? NEW_TEXT;
  const values = {
    accent: design.custom.accent,
    align: text.align,
    anchor: anchorOf(layer),
    color: text.color,
    ground: design.custom.ground,
    palette: design.palette,
    pattern: design.backdrop === "photo" ? "photo" : design.pattern,
    tool,
  };
  for (const [name, value] of Object.entries(values)) checkRadio(parts, name, value);
};

const setControl = (parts: Parts, name: Slider, value: number, label: string): void => {
  const { output, slider } = parts.controls[name];
  slider.value = String(value);
  paintRange(slider);
  output.value = label;
};

const syncSliders = (parts: Parts, { design, selected }: ViewState): void => {
  const { amount, angle, density, seed } = design;
  const layer = design.layers[selected];
  const textSize = (textOf(layer) ?? NEW_TEXT).size;
  const imageSize = (imageOf(layer) ?? NEW_IMAGE).size;
  setControl(parts, "density", density, parts.dialog.dataset[sizeKey(density)] ?? "");
  setControl(parts, "amount", amount, percent(amount));
  setControl(parts, "angle", angle, `${angle}°`);
  setControl(parts, "text-size", textSize, percent(textSize));
  setControl(parts, "image-size", imageSize, percent(imageSize));
  parts.seed.textContent = `#${seed}`;
};

const toolHint = (parts: Parts, { design, tool }: ViewState): string => {
  if (tool === "text") return message(parts, "hintPlace");
  return design.layers.length > 0 ? message(parts, "hintDrag") : "";
};

const hintOf = (parts: Parts, state: ViewState): string => {
  const guide = parts.guide.checked ? message(parts, "hintGuide") : "";
  return [toolHint(parts, state), guide].filter(Boolean).join(" ");
};

const syncPanels = (parts: Parts, state: ViewState): void => {
  const { backdrop, palette, pattern, photo } = state.design;
  parts.custom.hidden = palette !== "custom";
  // The trail map draws one route in the accent; there is no share to set.
  parts.amount.hidden = pattern === "trail";
  parts.patternSettings.hidden = backdrop === "photo";
  parts.photoSettings.hidden = backdrop !== "photo";
  parts.photoName.textContent = photo?.name ?? "";
  parts.lettering.dataset.tool = state.tool;
  parts.hint.textContent = hintOf(parts, state);
};

/** Shows the selected layer's settings, only those its kind has. */
const syncSettings = (parts: Parts, kind: string | undefined): void => {
  parts.layer.hidden = !kind;
  for (const part of parts.dialog.querySelectorAll<HTMLElement>("[data-cover-designer-for]")) {
    part.hidden = part.dataset.coverDesignerFor !== kind;
  }
};

const syncLayers = (parts: Parts, { design, selected }: ViewState): void => {
  const { layers } = design;
  syncLayerList(parts.layers, parts.layerRow, layers, selected, {
    empty: message(parts, "labelEmpty"),
    remove: message(parts, "labelRemove"),
  });
  const full = isFull(design);
  for (const add of parts.dialog.querySelectorAll<HTMLButtonElement>(
    '[data-cover-designer-action^="add-"]',
  )) {
    add.disabled = full;
  }
  parts.layersFull.hidden = !full;
  parts.layersEmpty.hidden = layers.length > 0;
  syncSettings(parts, layers[selected]?.kind);
};

const syncPlates = (parts: Parts, layer: Layer | undefined): void => {
  parts.plate.checked = (textOf(layer) ?? NEW_TEXT).plate;
  parts.imagePlate.checked = (imageOf(layer) ?? NEW_IMAGE).plate;
};

const syncWords = (parts: Parts, { design, selected }: ViewState): void => {
  const layer = design.layers[selected];
  const { value } = textOf(layer) ?? NEW_TEXT;
  if (parts.words.value !== value) parts.words.value = value;
  syncPlates(parts, layer);
  const palette = paletteOf(design);
  for (const swatch of parts.dialog.querySelectorAll<HTMLElement>(
    "[data-cover-designer-text-swatch]",
  )) {
    swatch.style.backgroundColor = palette[swatch.dataset.coverDesignerTextSwatch as keyof Palette];
  }
};

export const syncSave = (parts: Parts, { busy, canSave }: Pick<ViewState, "busy" | "canSave">) => {
  parts.use.disabled = busy || !canSave;
};

export const syncView = (parts: Parts, state: ViewState): void => {
  syncRadios(parts, state);
  syncSliders(parts, state);
  syncPanels(parts, state);
  syncLayers(parts, state);
  syncWords(parts, state);
  syncSave(parts, state);
};

export const showStatus = (parts: Parts, text: string): void => {
  parts.status.textContent = text;
};

export const showFailure = (parts: Parts, key: Message): void => {
  parts.errorText.textContent = message(parts, key);
  parts.error.hidden = false;
};

/** One color in a custom-color ramp: Tessera's swatch, cloned from the dialog's template. */
const rampSwatch = (
  template: HTMLTemplateElement,
  { hex, name, title }: { hex: string; name: string; title: string },
): HTMLLabelElement => {
  const label = template.content.firstElementChild!.cloneNode(true) as HTMLLabelElement;
  label.style.backgroundColor = hex;
  label.title = title;
  const input = label.querySelector("input")!;
  Object.assign(input, { name, value: hex });
  input.setAttribute("aria-label", title);
  return label;
};

/** Fills the custom-color ramps with a swatch for every step of every family. */
export const buildRamps = (parts: Parts): void => {
  const { dialog } = parts;
  for (const holder of dialog.querySelectorAll<HTMLElement>("[data-cover-designer-ramp]")) {
    const name = `${parts.inputId}-${holder.dataset.coverDesignerRamp ?? ""}`;
    for (const [family, steps] of Object.entries(RAMPS)) {
      const label = dialog.dataset[`ramp${family[0]!.toUpperCase()}${family.slice(1)}`];
      holder.append(
        ...Object.entries(steps).map(([step, hex]) =>
          rampSwatch(parts.rampSwatch, { hex, name, title: `${label} ${step}` }),
        ),
      );
    }
  }
};

const chip = (color: string): HTMLElement => {
  const element = document.createElement("i");
  element.style.backgroundColor = color;
  return element;
};

/** Paints each palette tile's three colors. */
export const paintChips = (parts: Parts): void => {
  for (const chips of parts.dialog.querySelectorAll<HTMLElement>("[data-cover-designer-chips]")) {
    const palette = PALETTES[chips.dataset.coverDesignerChips ?? ""];
    if (palette) chips.append(...[palette.ground, palette.shape, palette.accent].map(chip));
  }
};
