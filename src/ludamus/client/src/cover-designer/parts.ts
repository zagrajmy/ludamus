/**
 * The designer dialog's elements, found once when it mounts. The markup is
 * components/cover-designer.html: a part missing there is a broken template,
 * so finding throws rather than every use checking.
 */
export type Message =
  | "hintDrag"
  | "hintGuide"
  | "hintPlace"
  | "labelEmpty"
  | "labelRemove"
  | "messageHistoryFailed"
  | "messageLost"
  | "messageNotImage"
  | "messageSaveFailed"
  | "messageSaving"
  | "messageStarted"
  | "messageUnreadable"
  | "messageUnsupported"
  | "textPlaceholder";

const SLIDERS = ["density", "amount", "angle", "text-size", "image-size"] as const;
export type Slider = (typeof SLIDERS)[number];

/** A slider and the output that reads its value out. */
interface Control {
  output: HTMLOutputElement;
  slider: HTMLInputElement;
}

/** The earlier designs to start from; only a page that keeps designs has them. */
export interface HistoryParts {
  item: HTMLTemplateElement;
  list: HTMLElement;
  section: HTMLElement;
}

export interface Parts {
  amount: HTMLElement;
  controls: Record<Slider, Control>;
  cropNote: HTMLElement;
  custom: HTMLElement;
  dialog: HTMLDialogElement;
  error: HTMLElement;
  errorText: HTMLElement;
  guide: HTMLInputElement;
  /** The crop guide's upper edge, as a share of the cover's height (data-guide-top). */
  guideTop: number;
  hint: HTMLElement;
  history: HistoryParts | null;
  imageInput: HTMLInputElement;
  imagePlate: HTMLInputElement;
  inputId: string;
  layer: HTMLElement;
  layerRow: HTMLTemplateElement;
  layers: HTMLElement;
  layersEmpty: HTMLElement;
  layersFull: HTMLElement;
  lettering: HTMLCanvasElement;
  patternSettings: HTMLElement;
  photoInput: HTMLInputElement;
  photoName: HTMLElement;
  photoSettings: HTMLElement;
  photoThumb: HTMLCanvasElement;
  plate: HTMLInputElement;
  rampSwatch: HTMLTemplateElement;
  seed: HTMLElement;
  stage: HTMLCanvasElement;
  status: HTMLElement;
  use: HTMLButtonElement;
  words: HTMLInputElement;
}

const need = <T extends Element>(root: ParentNode, selector: string): T => {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`cover designer: the dialog has no ${selector}`);
  return element;
};

const marked = <T extends Element>(dialog: HTMLDialogElement, mark: string): T =>
  need<T>(dialog, `[data-cover-designer-${mark}]`);

const historyParts = (dialog: HTMLDialogElement): HistoryParts | null => {
  const section = dialog.querySelector<HTMLElement>("[data-cover-designer-history]");
  return (
    section && {
      item: marked(dialog, "history-item"),
      list: marked(dialog, "history-list"),
      section,
    }
  );
};

const controls = (dialog: HTMLDialogElement, inputId: string): Record<Slider, Control> =>
  Object.fromEntries(
    SLIDERS.map((name) => [
      name,
      {
        output: need<HTMLOutputElement>(dialog, `[data-cover-designer-out="${name}"]`),
        slider: need<HTMLInputElement>(dialog, `input[name="${inputId}-${name}"]`),
      },
    ]),
  ) as Record<Slider, Control>;

export const findParts = (dialog: HTMLDialogElement, inputId: string): Parts => ({
  amount: marked(dialog, "amount"),
  controls: controls(dialog, inputId),
  cropNote: marked(dialog, "crop-note"),
  custom: marked(dialog, "custom"),
  dialog,
  error: marked(dialog, "error"),
  errorText: marked(dialog, "error-text"),
  guide: need(dialog, ".cover-designer-guide"),
  guideTop: Number(dialog.dataset.guideTop) || 0.36,
  hint: marked(dialog, "hint"),
  history: historyParts(dialog),
  imageInput: marked(dialog, "image-input"),
  imagePlate: need(dialog, `[name="${inputId}-image-plate"]`),
  inputId,
  layer: marked(dialog, "layer"),
  layerRow: marked(dialog, "layer-row"),
  layers: marked(dialog, "layers"),
  layersEmpty: marked(dialog, "layers-empty"),
  layersFull: marked(dialog, "layers-full"),
  lettering: marked(dialog, "words"),
  patternSettings: marked(dialog, "pattern-settings"),
  photoInput: marked(dialog, "photo-input"),
  photoName: marked(dialog, "photo-name"),
  photoSettings: marked(dialog, "photo-settings"),
  photoThumb: marked(dialog, "photo-thumb"),
  plate: need(dialog, `[name="${inputId}-plate"]`),
  rampSwatch: marked(dialog, "ramp-swatch"),
  seed: need(dialog, '[data-cover-designer-out="seed"]'),
  stage: marked(dialog, "stage"),
  status: marked(dialog, "status"),
  use: need(dialog, '[data-cover-designer-action="use"]'),
  words: need(dialog, `[name="${inputId}-words"]`),
});

/** The dialog's copy for `key`, translated in the template. */
export const message = (parts: Parts, key: Message): string => parts.dialog.dataset[key] ?? "";
