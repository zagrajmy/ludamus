/**
 * Cover designer: draws a cover from a pattern, colors, texts and images (a
 * venue's or organizer's logo), and puts the result into a cover dropzone's
 * file input as if it were uploaded. Loaded on demand by src/cover-designer.ts.
 *
 * Markup: components/cover-designer.html renders the dialog inside a
 * <template>. The dialog moves into <body> on first open, outside the
 * surrounding form, and stays there. It opens on the same calm design every
 * time.
 */
import { closeModal, openModal } from "../modal";
import { paintRange } from "../range";
import { type DropZone, wireDrop } from "./drop";
import {
  type Box,
  contains,
  drawCropGuide,
  drawSelection,
  leavesCropBand,
  placeCentred,
  placeFor,
  type Point,
} from "./geometry";
import { type EarlierDesign, fetchDesigns, renderHistory } from "./history";
import { type CoverImage, imageBox, readPicture } from "./image";
import { syncLayerList } from "./layer-list";
import { drawLayers, type Layer } from "./layers";
import { customPalette, type Palette, PALETTES, type PatternId, PATTERNS, RAMPS } from "./palettes";
import { type CoverPhoto, drawPhoto, focusAfterDrag } from "./photo";
import {
  type CoverParts,
  createRenderer,
  type PatternSettings,
  renderCoverFile,
  type Renderer,
  WORDS_FONT,
} from "./render";
import { fromSaved, loadPicture, type SavedDesign, scaledFile, toSaved } from "./saved";
import { wireStage } from "./stage";
import { type Align, type CoverText, drawGhost, placeTextAround, type TextColor } from "./text";

export interface Design {
  amount: number;
  angle: number;
  /** Whether the pattern or the photo fills the cover; the other is kept for switching back. */
  backdrop: "pattern" | "photo";
  custom: { accent: string; ground: string };
  density: number;
  layers: Layer[];
  palette: string;
  pattern: PatternId;
  photo: CoverPhoto | null;
  seed: number;
}

type Tool = "select" | "text";

type Message =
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

/** A design about to be kept with the event, and the form fields it goes up in. */
interface KeptDesign {
  data: SavedDesign;
  field: HTMLInputElement;
  images: HTMLInputElement;
  pictures: ReturnType<typeof toSaved>["pictures"];
}

/** Texts and images together: more than this and a cover stops reading as a cover. */
const MAX_LAYERS = 6;

const STARTER: Design = {
  amount: 0.4,
  angle: 0,
  backdrop: "pattern",
  custom: { accent: RAMPS.coral[500], ground: RAMPS.warm[150] },
  density: 4.6,
  layers: [],
  palette: "hall",
  pattern: "dice",
  photo: null,
  seed: 1,
};

const NEW_TEXT: CoverText = {
  align: "left",
  color: "auto",
  kind: "text",
  plate: true,
  size: 1,
  value: "",
  x: 0,
  y: 0.5,
};

/** A new image's settings: no plate, since many logos come on their own white ground. */
const NEW_IMAGE = { plate: false, size: 1 };

/** The position grid's nine spots, as a layer's x and y. */
const ANCHORS: Record<string, Point> = Object.fromEntries(
  (["top", "middle", "bottom"] as const).flatMap((row, y) =>
    (["left", "center", "right"] as const).map((column, x) => [
      `${row}-${column}`,
      { x: x / 2, y: y / 2 },
    ]),
  ),
);

/** Where "Add text" and "Add image" put each new layer in turn, so a run of them doesn't pile up. */
const SPOTS: Point[] = ["middle-left", "top-left", "bottom-left", "top-right", "bottom-right"].map(
  (anchor) => ANCHORS[anchor]!,
);

/** Settings that only touch the texts and images: they redraw those, not the pattern. */
const LAYER_FIELDS = new Set([
  "align",
  "anchor",
  "color",
  "image-plate",
  "image-size",
  "plate",
  "text-size",
  "tool",
  "words",
]);

const anchorOf = (layer: Layer | undefined): string =>
  Object.entries(ANCHORS).find(([, at]) => at.x === layer?.x && at.y === layer.y)?.[0] ?? "";

const percent = (share: number): string => `${Math.round(share * 100)}%`;

/** Files as a file input holds them. */
const fileList = (files: readonly File[]): FileList => {
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(file);
  return transfer.files;
};

const empty = (field: HTMLInputElement | null): void => {
  if (field) field.value = "";
};

const paletteOf = (design: Design): Palette =>
  design.palette === "custom"
    ? customPalette(design.custom.ground, design.custom.accent)
    : (PALETTES[design.palette] ?? PALETTES.hall!);

const settingsOf = (design: Design, pattern: PatternId = design.pattern): PatternSettings => ({
  amount: design.amount,
  angle: design.angle,
  density: design.density,
  palette: paletteOf(design),
  pattern,
  seed: design.seed,
});

const between = (low: number, high: number): number => low + Math.random() * (high - low);
const newSeed = (): number => Math.floor(between(1, 10_000));
const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)]!;

const rerolled = (): Partial<Design> => ({
  amount: Number(between(0.2, 0.6).toFixed(2)),
  angle: Math.random() < 0.6 ? 0 : Math.round(between(-30, 30)),
  backdrop: "pattern",
  density: Number(between(3.2, 6.8).toFixed(1)),
  palette: pick(Object.keys(PALETTES)),
  pattern: pick(PATTERNS).id,
  seed: newSeed(),
});

/** Sizes a canvas to its box in device pixels, and returns the pixel ratio. */
const fitCanvas = (canvas: HTMLCanvasElement): number => {
  const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
  const box = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(box.width * ratio));
  canvas.height = Math.max(1, Math.round(box.height * ratio));
  return ratio;
};

let rendererPromise: Promise<Renderer> | null = null;

/**
 * One renderer for every designer on the page. Decided synchronously, so
 * calls that arrive together share one attempt. An attempt that fails, or
 * whose device is lost later, is forgotten and the next call starts afresh.
 */
const getRenderer = (): Promise<Renderer> => {
  if (rendererPromise) return rendererPromise;
  const attempt = createRenderer();
  rendererPromise = attempt;
  const forget = (): void => {
    if (rendererPromise === attempt) rendererPromise = null;
  };
  // A failed start rejects this chain, a lost device resolves it: either way it's forgotten.
  void attempt.then((renderer) => renderer.lost).then(forget, forget);
  return attempt;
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

const chip = (color: string): HTMLElement => {
  const element = document.createElement("i");
  element.style.backgroundColor = color;
  return element;
};

/** The test modal.ts uses to tell a backdrop click from one on the dialog. */
const outsideBox = (element: Element, event: MouseEvent): boolean => {
  const box = element.getBoundingClientRect();
  return (
    event.clientX < box.left ||
    event.clientX > box.right ||
    event.clientY < box.top ||
    event.clientY > box.bottom
  );
};

const sizeKey = (density: number): string => {
  if (density < 4) return "sizeLarge";
  return density < 6.5 ? "sizeMedium" : "sizeSmall";
};

/** Whether a key press lands in a field that takes typing, where letters are not shortcuts. */
const typing = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement
    ? !["checkbox", "radio", "range"].includes(target.type)
    : target instanceof HTMLTextAreaElement;

const SHORTCUTS: Record<string, Tool> = { t: "text", T: "text", v: "select", V: "select" };

const ignoresKey = (event: KeyboardEvent): boolean =>
  typing(event.target) || event.ctrlKey || event.metaKey || event.altKey;

/**
 * T picks the Text tool and V the Select tool, as in drawing apps. Escape puts
 * the Text tool down; with the Select tool it is left to close the dialog.
 */
const shortcutFor = (event: KeyboardEvent, tool: Tool): Tool | undefined => {
  if (ignoresKey(event)) return undefined;
  if (event.key === "Escape") return tool === "text" ? "select" : undefined;
  return SHORTCUTS[event.key];
};

class Designer {
  private readonly dialog: HTMLDialogElement;
  private readonly inputId: string;
  private design: Design = structuredClone(STARTER);
  private renderer: Renderer | null = null;
  private frame = 0;
  /** Whether the next frame must redraw the pattern too, not only the lettering. */
  private patternStale = true;
  /** The layer being edited, as an index into `design.layers`; -1 for none. */
  private selected = -1;
  private tool: Tool = "select";
  /** Where each layer landed in the last preview frame, in the lettering canvas's pixels. */
  private boxes: (Box | null)[] = [];
  /** The picked layer's box when a drag began. */
  private dragFrom: Box | null = null;
  /** The photo's focal point when a drag on the empty preview began. */
  private photoFrom: Point | null = null;
  /** Whether a save is encoding, which holds "Use cover" down. */
  private busy = false;
  /** The sphere's earlier designs, once fetched; null until then. */
  private earlier: EarlierDesign[] | null = null;
  /**
   * Goes up on every open, dismissal and save. A save owns the dialog only
   * while its number is the latest: after that it fills nothing and leaves the
   * button and the status line alone.
   */
  private turn = 0;
  /**
   * Goes up on every pick of an earlier design and on every edit: an earlier
   * design applies only if nothing has happened since it was picked.
   */
  private pick = 0;
  /** Goes up on every background change: a photo still decoding yields to a later one. */
  private backdropTurn = 0;
  /**
   * Goes up on every photo asked for, and when an earlier design or the photo
   * already on its tile takes over: only the latest one becomes the photo.
   */
  private photoTurn = 0;
  /** How many earlier designs are loading their pictures; the list is busy meanwhile. */
  private loadingPicks = 0;
  /** The layer a drag on the preview moves, whatever gets selected meanwhile. */
  private dragged: Layer | null = null;
  /** The cover this designer last put in the input; any other file there drops the design. */
  private placed: File | null = null;

  private readonly actions: Record<string, (button: HTMLButtonElement) => void> = {
    "add-image": () => this.imageInput.click(),
    "add-text": () => this.addText(this.nextSpot()),
    "new-layout": () => this.change({ seed: newSeed() }),
    "remove-layer": (button) => this.removeLayer(Number(button.dataset.index)),
    "replace-photo": () => this.photoInput.click(),
    reroll: () => this.change(rerolled()),
    "select-layer": (button) => this.select(Number(button.dataset.index)),
    use: () => void this.use(),
    "use-design": (button) => void this.startFrom(Number(button.dataset.index)),
  };

  constructor(dialog: HTMLDialogElement, inputId: string) {
    this.dialog = dialog;
    this.inputId = inputId;
    this.buildRamps();
    this.paintChips();
    dialog.addEventListener("input", (event) => this.onInput(event));
    dialog.addEventListener("click", (event) => this.onClick(event));
    dialog.addEventListener("keydown", (event) => this.onKey(event));
    // modal.ts wires [data-modal-close] at load only; this dialog arrives later.
    for (const close of dialog.querySelectorAll("[data-modal-close]")) {
      close.addEventListener("click", () => {
        this.dismiss();
        closeModal(dialog.id, { updateUrl: false });
      });
    }
    // Escape fires `cancel`; a backdrop click lands on the dialog element itself,
    // outside its box, which is when modal.ts closes it (its border is inside).
    dialog.addEventListener("cancel", () => this.dismiss());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog && outsideBox(dialog, event)) this.dismiss();
    });
    new ResizeObserver(() => this.render()).observe(this.stage);
    wireStage(this.lettering, {
      drag: (moved) => this.drag(moved),
      over: (point) => this.tool === "select" && this.movable(point),
      pick: (point) => this.pickAt(point),
      place: (point) => this.placeAt(point),
      placing: () => this.tool === "text",
    });
    wireDrop(dialog, this.lettering, (files, where) => void this.take(files, where));
    this.photoInput.addEventListener("change", () => {
      void this.addPhoto(this.photoInput.files?.[0]);
      this.photoInput.value = "";
    });
    const cover = document.getElementById(inputId);
    if (cover instanceof HTMLInputElement)
      cover.addEventListener("change", () => this.forget(cover));
    this.imageInput.addEventListener("change", () => {
      void this.addImages([...(this.imageInput.files ?? [])]);
      // Clear it, so choosing the same file again still counts as a change.
      this.imageInput.value = "";
    });
  }

  /**
   * Drops any save in flight the moment the person leaves. The dialog itself
   * closes later, after modal.ts's view transition, so `open` is no guard.
   */
  private dismiss(): void {
    this.turn += 1;
  }

  async open(): Promise<void> {
    this.turn += 1;
    this.busy = false;
    this.tool = "select";
    this.sync();
    this.status("");
    await openModal(this.dialog.id, { updateUrl: false });
    this.render();
    void this.loadHistory();
    try {
      await this.startRenderer();
      this.render();
    } catch (error) {
      console.error("cover designer: WebGPU is unavailable", error);
      this.fail("messageUnsupported");
    }
  }

  /** Fetches the sphere's earlier designs once, where the page keeps designs at all. */
  private async loadHistory(): Promise<void> {
    const url = this.dialog.dataset.designsUrl;
    if (!url || this.earlier) return;
    try {
      this.earlier = await fetchDesigns(url);
    } catch (error) {
      this.historyFailed(error);
      return;
    }
    this.showHistory(this.earlier);
  }

  private historyFailed(error: unknown): void {
    console.warn("cover designer: earlier designs did not load", error);
    // NOTE: a save in progress keeps the status line; its outcome matters more.
    if (!this.busy) this.status(this.text("messageHistoryFailed"));
  }

  private showHistory(designs: readonly EarlierDesign[]): void {
    this.part<HTMLElement>("[data-cover-designer-history]")!.hidden = designs.length === 0;
    renderHistory(
      this.part<HTMLElement>("[data-cover-designer-history-list]")!,
      this.part<HTMLTemplateElement>("[data-cover-designer-history-item]")!,
      designs,
    );
  }

  /** Replaces the design with an earlier one; a picture that will not load is left out. */
  private async startFrom(index: number): Promise<void> {
    const earlier = this.earlier?.[index];
    if (!earlier) return;
    const pick = ++this.pick;
    const pictures = await this.loadPictures(earlier.assets);
    if (pick !== this.pick) return;
    this.photoTurn += 1;
    this.selected = -1;
    this.change(fromSaved(earlier.design, pictures));
    this.status(this.text("messageStarted").replace("{name}", earlier.event));
  }

  /** Loads an earlier design's pictures, with the list marked busy until they are in. */
  private async loadPictures(urls: readonly string[]): Promise<(HTMLImageElement | null)[]> {
    const list = this.part<HTMLElement>("[data-cover-designer-history-list]")!;
    this.loadingPicks += 1;
    list.setAttribute("aria-busy", "true");
    try {
      return await Promise.all(urls.map(loadPicture));
    } finally {
      this.loadingPicks -= 1;
      list.setAttribute("aria-busy", String(this.loadingPicks > 0));
    }
  }

  private async startRenderer(): Promise<void> {
    const renderer = await getRenderer();
    if (renderer !== this.renderer) void renderer.lost.then(() => this.fail("messageLost"));
    this.renderer = renderer;
    this.part<HTMLElement>("[data-cover-designer-error]")!.hidden = true;
    this.syncSave();
  }

  private get useButton(): HTMLButtonElement {
    return this.part<HTMLButtonElement>('[data-cover-designer-action="use"]')!;
  }

  private get stage(): HTMLCanvasElement {
    return this.part<HTMLCanvasElement>("[data-cover-designer-stage]")!;
  }

  private get lettering(): HTMLCanvasElement {
    return this.part<HTMLCanvasElement>("[data-cover-designer-words]")!;
  }

  private get imageInput(): HTMLInputElement {
    return this.part<HTMLInputElement>("[data-cover-designer-image-input]")!;
  }

  private get photoInput(): HTMLInputElement {
    return this.part<HTMLInputElement>("[data-cover-designer-photo-input]")!;
  }

  private get wordsField(): HTMLInputElement {
    return this.part<HTMLInputElement>(`[name="${this.inputId}-words"]`)!;
  }

  private part<T extends Element>(selector: string): T | null {
    return this.dialog.querySelector<T>(selector);
  }

  private text(key: Message): string {
    return this.dialog.dataset[key] ?? "";
  }

  /** A message about one file, with its name put in. */
  private aboutFile(key: Message, file: File): string {
    return this.text(key).replace("{name}", file.name);
  }

  private current(): Layer | undefined {
    return this.design.layers[this.selected];
  }

  private currentText(): CoverText | undefined {
    const layer = this.current();
    return layer?.kind === "text" ? layer : undefined;
  }

  private currentImage(): CoverImage | undefined {
    const layer = this.current();
    return layer?.kind === "image" ? layer : undefined;
  }

  private buildRamps(): void {
    const swatch = this.part<HTMLTemplateElement>("[data-cover-designer-ramp-swatch]")!;
    for (const holder of this.dialog.querySelectorAll<HTMLElement>("[data-cover-designer-ramp]")) {
      const name = `${this.inputId}-${holder.dataset.coverDesignerRamp ?? ""}`;
      for (const [family, steps] of Object.entries(RAMPS)) {
        const label = this.dialog.dataset[`ramp${family[0]!.toUpperCase()}${family.slice(1)}`];
        holder.append(
          ...Object.entries(steps).map(([step, hex]) =>
            rampSwatch(swatch, { hex, name, title: `${label} ${step}` }),
          ),
        );
      }
    }
  }

  private paintChips(): void {
    for (const chips of this.dialog.querySelectorAll<HTMLElement>("[data-cover-designer-chips]")) {
      const palette = PALETTES[chips.dataset.coverDesignerChips ?? ""];
      if (palette) chips.append(...[palette.ground, palette.shape, palette.accent].map(chip));
    }
  }

  /** Marks an edit, so an earlier design still loading does not overwrite it. */
  private touch(): void {
    this.pick += 1;
  }

  private onInput(event: Event): void {
    const { target } = event;
    if (!(target instanceof HTMLInputElement)) return;
    this.touch();
    const field = target.name.slice(this.inputId.length + 1);
    this.apply(field, target);
    this.sync();
    this.render(!LAYER_FIELDS.has(field));
  }

  private apply(field: string, target: HTMLInputElement): void {
    const { design } = this;
    const { value } = target;
    const updates: Record<string, () => void> = {
      accent: () =>
        Object.assign(design, { custom: { ...design.custom, accent: value }, palette: "custom" }),
      align: () => this.edit({ align: value as Align }),
      amount: () => (design.amount = Number(value)),
      anchor: () => this.edit({ ...ANCHORS[value] }),
      angle: () => (design.angle = Number(value)),
      color: () => this.edit({ color: value as TextColor }),
      density: () => (design.density = Number(value)),
      ground: () =>
        Object.assign(design, { custom: { ...design.custom, ground: value }, palette: "custom" }),
      "image-plate": () => this.edit({ plate: target.checked }),
      "image-size": () => this.edit({ size: Number(value) }),
      palette: () => (design.palette = value),
      pattern: () => this.choose(value),
      plate: () => this.edit({ plate: target.checked }),
      "text-size": () => this.edit({ size: Number(value) }),
      tool: () => (this.tool = value as Tool),
      words: () => {
        this.edit({ value });
        this.loadGlyphs(value);
      },
    };
    updates[field]?.();
  }

  /** A pattern tile sets the pattern; "Your image" uses the photo, asking for one first. */
  private choose(value: string): void {
    this.backdropTurn += 1;
    if (value !== "photo") {
      Object.assign(this.design, { backdrop: "pattern", pattern: value as PatternId });
    } else if (this.design.photo) {
      this.photoTurn += 1;
      this.design.backdrop = "photo";
    } else {
      this.photoInput.click();
    }
  }

  /** The photo when it is the background, else null. */
  private backgroundPhoto(): CoverPhoto | null {
    return this.design.backdrop === "photo" ? this.design.photo : null;
  }

  /** Changes the selected layer; the panel shows only the settings its kind has. */
  private edit(update: Partial<CoverImage> | Partial<CoverText>): void {
    const layer = this.current();
    if (layer) Object.assign(layer, update);
  }

  private onClick(event: Event): void {
    const button = (event.target as Element).closest<HTMLButtonElement>(
      "[data-cover-designer-action]",
    );
    if (!button) return;
    this.touch();
    this.actions[button.dataset.coverDesignerAction ?? ""]?.(button);
  }

  private onKey(event: KeyboardEvent): void {
    const tool = shortcutFor(event, this.tool);
    if (!tool) return;
    // Escape would otherwise close the dialog too.
    if (event.key === "Escape") event.preventDefault();
    this.useTool(tool);
  }

  private useTool(tool: Tool): void {
    this.tool = tool;
    this.sync();
    this.render(false);
  }

  private change(update: Partial<Design>): void {
    // A reroll or an earlier design changes the background too.
    if (update.backdrop !== undefined) this.backdropTurn += 1;
    Object.assign(this.design, update);
    this.sync();
    this.render();
  }

  private full(): boolean {
    return this.design.layers.length >= MAX_LAYERS;
  }

  private nextSpot(): Point {
    return SPOTS[this.design.layers.length % SPOTS.length]!;
  }

  /** Puts a new layer on top and selects it. */
  private insert(layer: Layer): void {
    const { layers } = this.design;
    layers.push(layer);
    this.selected = layers.length - 1;
    this.useTool("select");
  }

  private addText(at: Point): void {
    if (this.full()) return;
    this.insert({ ...NEW_TEXT, ...at });
    this.wordsField.focus();
  }

  /** Dropped files: on the "Your image" tile, the background; elsewhere, images on the cover. */
  private async take(files: File[], where: DropZone): Promise<void> {
    this.touch();
    if (where.zone === "photo") return this.addPhoto(files[0]);
    return this.addImages(files, where.zone === "preview" ? where.share : undefined);
  }

  /** Reads a picture, or says in the status line why the file is turned away. */
  private async read(file: File): Promise<HTMLImageElement | null> {
    if (!file.type.startsWith("image/")) {
      this.status(this.aboutFile("messageNotImage", file));
      return null;
    }
    try {
      const picture = await readPicture(file);
      this.status("");
      return picture;
    } catch (error) {
      console.warn(error);
      this.status(this.aboutFile("messageUnreadable", file));
      return null;
    }
  }

  /** Adds image files one by one, while there is room. */
  private async addImages(files: readonly File[], share?: Point): Promise<void> {
    for (const file of files) await this.addImage(file, share);
  }

  private async addImage(file: File, share?: Point): Promise<void> {
    if (this.full()) return;
    const picture = await this.read(file);
    // Another layer may have taken the last place while the file decoded.
    if (!picture || this.full()) return;
    this.insert(
      this.placeImage({ ...NEW_IMAGE, kind: "image", name: file.name, picture, x: 0, y: 0 }, share),
    );
  }

  /** Makes the file the background, centred until the preview is dragged. */
  private async addPhoto(file: File | undefined): Promise<void> {
    if (!file) return;
    const turn = ++this.backdropTurn;
    const asked = ++this.photoTurn;
    const picture = await this.read(file);
    // A photo asked for later wins, whichever decodes first.
    if (picture && asked === this.photoTurn) {
      this.usePhoto({ name: file.name, picture, x: 0.5, y: 0.5 }, turn);
    }
  }

  /** A background picked while the photo decoded stays; the photo then waits on its tile. */
  private usePhoto(photo: CoverPhoto, turn: number): void {
    this.change(turn === this.backdropTurn ? { backdrop: "photo", photo } : { photo });
  }

  /** Centres an image on the drop point (shares of the preview), or puts it on the next free spot. */
  private placeImage(image: CoverImage, share?: Point): CoverImage {
    const { height, width } = this.lettering;
    const spot = share
      ? placeCentred(this.lettering, imageBox(this.lettering, image), {
          x: share.x * width,
          y: share.y * height,
        })
      : this.nextSpot();
    return { ...image, ...spot };
  }

  private removeLayer(index: number): void {
    const { layers } = this.design;
    layers.splice(index, 1);
    if (this.selected >= index)
      this.selected = Math.min(Math.max(this.selected - 1, 0), layers.length - 1);
    this.sync();
    this.render(false);
    this.focusAfterRemoval();
  }

  /** The removed row took focus with it; hand it to the layer now selected, or to Add text. */
  private focusAfterRemoval(): void {
    const row = this.part<HTMLButtonElement>(
      `[data-cover-designer-action="select-layer"][data-index="${this.selected}"]`,
    );
    (row ?? this.part<HTMLButtonElement>('[data-cover-designer-action="add-text"]'))?.focus();
  }

  private select(index: number): void {
    this.selected = index;
    this.sync();
    this.render(false);
  }

  /** Whether a press here would move something: a layer, or the photo behind. */
  private movable(point: Point): boolean {
    return this.layerAt(point) >= 0 || this.backgroundPhoto() !== null;
  }

  /** The topmost layer under a point, or -1. */
  private layerAt(point: Point): number {
    return this.boxes.findLastIndex((box) => box !== null && contains(box, point));
  }

  /** Picks the layer under the point, or, over nothing with a photo background, the photo. */
  private pickAt(point: Point): boolean {
    const index = this.layerAt(point);
    this.select(index);
    this.dragged = this.design.layers[index] ?? null;
    this.dragFrom = this.boxes[index] ?? null;
    this.photoFrom = this.photoStart(index);
    return this.dragFrom !== null || this.photoFrom !== null;
  }

  /** Where the photo's focus starts a drag: only a press on no layer moves it. */
  private photoStart(index: number): Point | null {
    const photo = index < 0 ? this.backgroundPhoto() : null;
    return photo && { x: photo.x, y: photo.y };
  }

  private drag(moved: Point): void {
    this.touch();
    if (this.dragFrom) this.dragLayer(this.dragFrom, moved);
    else if (this.photoFrom) this.dragPhoto(this.photoFrom, moved);
  }

  private dragLayer(from: Box, moved: Point): void {
    const layer = this.dragged;
    // The layer may be gone: removed, or replaced by an earlier design.
    if (!layer || !this.design.layers.includes(layer)) {
      this.dragFrom = null;
      return;
    }
    Object.assign(
      layer,
      placeFor(this.lettering, from, { x: from.x + moved.x, y: from.y + moved.y }),
    );
    this.sync();
    this.render(false);
  }

  private dragPhoto(from: Point, moved: Point): void {
    const { photo } = this.design;
    if (!photo) return;
    Object.assign(photo, focusAfterDrag(this.lettering, photo, from, moved));
    this.render(false);
  }

  private placeAt(point: Point): void {
    const ctx = this.lettering.getContext("2d");
    if (!ctx) return;
    this.touch();
    this.addText(placeTextAround(ctx, NEW_TEXT, this.text("textPlaceholder"), point));
  }

  private sync(): void {
    this.syncRadios();
    this.syncSliders();
    this.syncPanels();
    this.syncLayers();
    this.syncWords();
    this.syncSave();
  }

  private syncRadios(): void {
    const { custom, palette, pattern } = this.design;
    const text = this.currentText() ?? NEW_TEXT;
    const values = {
      accent: custom.accent,
      align: text.align,
      anchor: anchorOf(this.current()),
      color: text.color,
      ground: custom.ground,
      palette,
      pattern: this.design.backdrop === "photo" ? "photo" : pattern,
      tool: this.tool,
    };
    for (const [name, value] of Object.entries(values)) this.checkRadio(name, value);
  }

  /** Checks the radio with `value` in group `name`, or clears the group when none has it. */
  private checkRadio(name: string, value: string): void {
    for (const radio of this.dialog.querySelectorAll<HTMLInputElement>(
      `input[type="radio"][name="${this.inputId}-${name}"]`,
    )) {
      radio.checked = radio.value === value;
    }
  }

  private syncSliders(): void {
    const { amount, angle, density, seed } = this.design;
    const textSize = (this.currentText() ?? NEW_TEXT).size;
    const imageSize = (this.currentImage() ?? NEW_IMAGE).size;
    this.setControl("density", density, this.dialog.dataset[sizeKey(density)] ?? "");
    this.setControl("amount", amount, percent(amount));
    this.setControl("angle", angle, `${angle}°`);
    this.setControl("text-size", textSize, percent(textSize));
    this.setControl("image-size", imageSize, percent(imageSize));
    this.part<HTMLElement>('[data-cover-designer-out="seed"]')!.textContent = `#${seed}`;
  }

  private setControl(control: string, value: number, label: string): void {
    const slider = this.part<HTMLInputElement>(`input[name="${this.inputId}-${control}"]`)!;
    slider.value = String(value);
    paintRange(slider);
    this.part<HTMLOutputElement>(`[data-cover-designer-out="${control}"]`)!.value = label;
  }

  private syncPanels(): void {
    const { backdrop, palette, pattern, photo } = this.design;
    this.part<HTMLElement>("[data-cover-designer-custom]")!.hidden = palette !== "custom";
    // The trail map draws one route in the accent; there is no share to set.
    this.part<HTMLElement>("[data-cover-designer-amount]")!.hidden = pattern === "trail";
    this.part<HTMLElement>("[data-cover-designer-pattern-settings]")!.hidden = backdrop === "photo";
    this.part<HTMLElement>("[data-cover-designer-photo-settings]")!.hidden = backdrop !== "photo";
    this.part<HTMLElement>("[data-cover-designer-photo-name]")!.textContent = photo?.name ?? "";
    this.lettering.dataset.tool = this.tool;
    this.part<HTMLElement>("[data-cover-designer-hint]")!.textContent = this.hint();
  }

  private hint(): string {
    const guide = this.part<HTMLInputElement>(".cover-designer-guide")!.checked;
    return [this.toolHint(), guide ? this.text("hintGuide") : ""].filter(Boolean).join(" ");
  }

  private toolHint(): string {
    if (this.tool === "text") return this.text("hintPlace");
    return this.design.layers.length > 0 ? this.text("hintDrag") : "";
  }

  private syncLayers(): void {
    const { layers } = this.design;
    syncLayerList(
      this.part<HTMLElement>("[data-cover-designer-layers]")!,
      this.part<HTMLTemplateElement>("[data-cover-designer-layer-row]")!,
      layers,
      this.selected,
      { empty: this.text("labelEmpty"), remove: this.text("labelRemove") },
    );
    const full = this.full();
    for (const add of this.dialog.querySelectorAll<HTMLButtonElement>(
      '[data-cover-designer-action^="add-"]',
    )) {
      add.disabled = full;
    }
    this.part<HTMLElement>("[data-cover-designer-layers-full]")!.hidden = !full;
    this.part<HTMLElement>("[data-cover-designer-layers-empty]")!.hidden = layers.length > 0;
    this.syncSettings();
  }

  /** Shows the selected layer's settings, only those its kind has. */
  private syncSettings(): void {
    const kind = this.current()?.kind;
    this.part<HTMLElement>("[data-cover-designer-layer]")!.hidden = !kind;
    for (const part of this.dialog.querySelectorAll<HTMLElement>("[data-cover-designer-for]")) {
      part.hidden = part.dataset.coverDesignerFor !== kind;
    }
  }

  private syncWords(): void {
    const text = this.currentText() ?? NEW_TEXT;
    if (this.wordsField.value !== text.value) this.wordsField.value = text.value;
    this.syncPlates(text);
    const palette = paletteOf(this.design);
    for (const swatch of this.dialog.querySelectorAll<HTMLElement>(
      "[data-cover-designer-text-swatch]",
    )) {
      swatch.style.backgroundColor =
        palette[swatch.dataset.coverDesignerTextSwatch as keyof Palette];
    }
  }

  private syncPlates(text: CoverText): void {
    const image = this.currentImage() ?? NEW_IMAGE;
    this.part<HTMLInputElement>(`[name="${this.inputId}-plate"]`)!.checked = text.plate;
    this.part<HTMLInputElement>(`[name="${this.inputId}-image-plate"]`)!.checked = image.plate;
  }

  /** Redraws on the next frame; `patterns` false when only the lettering changed. */
  private render(patterns = true): void {
    this.patternStale ||= patterns;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }

  private draw(): void {
    if (!this.dialog.open) return;
    // Texts, images, the photo and the crop note need no GPU, so they stay live without one.
    this.drawWords();
    this.drawPhotoThumb();
    if (this.patternStale && this.renderer?.alive()) {
      this.drawPatterns(this.renderer);
      this.patternStale = false;
    }
  }

  private drawPatterns(renderer: Renderer): void {
    fitCanvas(this.stage);
    renderer.draw(this.stage, settingsOf(this.design));
    for (const thumb of this.dialog.querySelectorAll<HTMLCanvasElement>(
      "[data-cover-designer-thumb]",
    )) {
      fitCanvas(thumb);
      renderer.draw(thumb, settingsOf(this.design, thumb.dataset.coverDesignerThumb as PatternId));
    }
  }

  private drawWords(): void {
    const canvas = this.lettering;
    const ratio = fitCanvas(canvas);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const palette = paletteOf(this.design);
    this.boxes = drawLayers(ctx, this.design.layers, palette, this.backgroundPhoto());
    this.drawCurrent(ctx, palette, ratio);
    this.part<HTMLElement>("[data-cover-designer-crop-note]")!.hidden = !leavesCropBand(
      this.boxes,
      canvas.height,
    );
    if (this.part<HTMLInputElement>(".cover-designer-guide")!.checked) {
      drawCropGuide(ctx, ratio);
    }
  }

  /** Shows the photo on the "Your image" tile once there is one. */
  private drawPhotoThumb(): void {
    const { photo } = this.design;
    const thumb = this.part<HTMLCanvasElement>("[data-cover-designer-photo-thumb]")!;
    thumb.hidden = !photo;
    const ctx = photo && thumb.getContext("2d");
    if (!ctx) return;
    fitCanvas(thumb);
    drawPhoto(ctx, { ...photo, x: 0.5, y: 0.5 });
  }

  /** Rings the layer being edited; an empty text shows its placeholder so it can be found. */
  private drawCurrent(ctx: CanvasRenderingContext2D, palette: Palette, ratio: number): void {
    const box = this.boxes[this.selected] ?? this.ghost(ctx, palette);
    if (!box) return;
    this.boxes[this.selected] = box;
    drawSelection(ctx, box, ratio);
  }

  private ghost(ctx: CanvasRenderingContext2D, palette: Palette): Box | null {
    const text = this.currentText();
    const ground = { onPhoto: this.backgroundPhoto() !== null, palette };
    return text ? drawGhost(ctx, text, ground, this.text("textPlaceholder")) : null;
  }

  /** Redraws once Outfit has every glyph the words use (Polish letters live in another file). */
  private loadGlyphs(text: string): void {
    document.fonts.load(WORDS_FONT, text).then(
      () => this.render(false),
      (error: unknown) => console.warn("cover designer: Outfit did not load", error),
    );
  }

  /** Whether a cover can be saved now: a photo background needs no GPU, a pattern does. */
  private canSave(): boolean {
    return this.backgroundPhoto() !== null || Boolean(this.renderer?.alive());
  }

  private syncSave(): void {
    this.useButton.disabled = this.busy || !this.canSave();
  }

  /** What the click saw is what gets saved, whatever changes during the encode. */
  private partsOf(): CoverParts {
    const photo = this.backgroundPhoto();
    return {
      // NOTE: shallow copies: a loaded picture never changes, and an <img>
      // cannot be structured-cloned.
      layers: this.design.layers.map((layer) => ({ ...layer })),
      photo: photo ? { ...photo } : null,
      renderer: photo ? null : this.renderer,
      settings: settingsOf(this.design),
    };
  }

  private async use(): Promise<void> {
    const input = document.getElementById(this.inputId);
    if (!(input instanceof HTMLInputElement) || !this.canSave()) return;
    const parts = this.partsOf();
    const kept = this.keptDesign(input);
    this.turn += 1;
    const save = this.turn;
    this.busy = true;
    this.syncSave();
    this.status(this.text("messageSaving"));
    const [file, pictures] = await Promise.all([
      this.attempt(save, () => renderCoverFile(parts)),
      this.scaled(kept),
    ]);
    if (this.stillWanted(save, file, parts.renderer)) {
      this.keep(kept, pictures);
      this.fill(input, file);
    }
    this.settle(save);
  }

  /** The cover's form field named `name`, when the page posts one. */
  private formInput(input: HTMLInputElement, name: string | undefined): HTMLInputElement | null {
    const element = name ? input.form?.elements.namedItem(name) : null;
    return element instanceof HTMLInputElement ? element : null;
  }

  /** The design as the click saw it, where the page keeps designs with the cover. */
  private keptDesign(input: HTMLInputElement): KeptDesign | null {
    const field = this.formInput(input, this.dialog.dataset.designField);
    const images = this.formInput(input, this.dialog.dataset.designImagesField);
    if (!field || !images) return null;
    return { field, images, ...toSaved(this.design) };
  }

  /** The design's pictures as files, scaled down; null when one will not scale. */
  private async scaled(kept: KeptDesign | null): Promise<File[] | null> {
    if (!kept) return null;
    try {
      return await Promise.all(kept.pictures.map(scaledFile));
    } catch (error) {
      console.warn("cover designer: the design will not be kept", error);
      return null;
    }
  }

  /** Puts the design and its pictures in the form; without them the cover still goes. */
  private keep(kept: KeptDesign | null, pictures: File[] | null): void {
    if (!kept) return;
    kept.images.files = fileList(pictures ?? []);
    kept.field.value = pictures ? JSON.stringify(kept.data) : "";
  }

  /** Drops the kept design once the cover input holds a file this designer did not make. */
  private forget(input: HTMLInputElement): void {
    if (input.files?.[0] === this.placed) return;
    this.placed = null;
    const { designField, designImagesField } = this.dialog.dataset;
    for (const name of [designField, designImagesField]) empty(this.formInput(input, name));
  }

  /** Runs one save; on failure says so, unless the dialog has moved on since. */
  private async attempt(save: number, render: () => Promise<File>): Promise<File | null> {
    try {
      return await render();
    } catch (error) {
      console.error("cover designer: saving the image failed", error);
      if (save === this.turn) this.status(this.text("messageSaveFailed"));
      return null;
    }
  }

  /**
   * Whether a finished save still belongs in the input: it made a file, its
   * dialog is the one open (Cancel drops it), and the GPU it drew with survived.
   */
  private stillWanted(save: number, file: File | null, renderer: Renderer | null): file is File {
    // NOTE: a lost GPU device draws nothing and raises no error, so a save
    // made across the loss would hold the words alone.
    return file !== null && this.owns(save) && (renderer?.alive() ?? true);
  }

  /** Whether the save started in the dialog still open, with no open, dismissal or save since. */
  private owns(save: number): boolean {
    return this.dialog.open && save === this.turn;
  }

  /** Hands the button back once the save is done, unless the dialog has moved on since. */
  private settle(save: number): void {
    if (save !== this.turn) return;
    this.busy = false;
    this.syncSave();
  }

  /** Puts the rendered cover into the file input; dropzone.ts previews it on `change`. */
  private fill(input: HTMLInputElement, file: File): void {
    input.files = fileList([file]);
    this.placed = file;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    this.status("");
    closeModal(this.dialog.id, { updateUrl: false });
  }

  private status(text: string): void {
    this.part<HTMLElement>("[data-cover-designer-status]")!.textContent = text;
  }

  private fail(key: Message): void {
    this.part<HTMLElement>("[data-cover-designer-error-text]")!.textContent = this.text(key);
    this.part<HTMLElement>("[data-cover-designer-error]")!.hidden = false;
    this.syncSave();
  }
}

const designers = new Map<string, Designer>();

const liveDesigner = (inputId: string): Designer | undefined =>
  document.getElementById(`cover-designer-${inputId}`)?.isConnected
    ? designers.get(inputId)
    : undefined;

/** Moves the dialog out of its <template> into <body>, replacing a stale copy. */
const mountDesigner = (inputId: string): Designer | undefined => {
  const template = document.querySelector<HTMLTemplateElement>(
    `template[data-cover-designer-template="${CSS.escape(inputId)}"]`,
  );
  const dialog = template?.content.firstElementChild?.cloneNode(true);
  if (!(dialog instanceof HTMLDialogElement)) return undefined;
  document.getElementById(dialog.id)?.remove();
  document.body.append(dialog);
  const designer = new Designer(dialog, inputId);
  designers.set(inputId, designer);
  return designer;
};

/** Opens the designer for the file input `inputId`, mounting its dialog the first time. */
export const openDesigner = (inputId: string): Promise<void> | undefined =>
  (liveDesigner(inputId) ?? mountDesigner(inputId))?.open();
