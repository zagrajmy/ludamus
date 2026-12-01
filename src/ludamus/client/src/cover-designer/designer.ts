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
import { closeModal, MODAL_CLOSING, openModal, wireCloseButtons } from "../modal";
import {
  ANCHORS,
  backgroundPhoto,
  type Design,
  isFull,
  NEW_IMAGE,
  NEW_TEXT,
  newSeed,
  nextSpot,
  rerolled,
  settingsOf,
  STARTER,
  type Tool,
} from "./design";
import { type DropZone, wireDrop } from "./drop";
import { type Box, contains, placeCentred, placeFor, type Point } from "./geometry";
import { EarlierDesigns } from "./history";
import { type CoverImage, imageBox, readPicture } from "./image";
import type { Layer } from "./layers";
import type { PatternId } from "./palettes";
import { findParts, type Message, message, type Parts } from "./parts";
import { type CoverPhoto, focusAfterDrag } from "./photo";
import { drawLettering, drawPatterns, drawPhotoThumb } from "./preview";
import {
  type CoverParts,
  renderCoverFile,
  type Renderer,
  sharedRenderer,
  WORDS_FONT,
} from "./render";
import { fromSaved } from "./saved";
import { dropDesign, keepDesign, keptDesign, putCover, scaledPictures } from "./save";
import { wireStage } from "./stage";
import { type Align, type CoverText, placeTextAround, type TextColor } from "./text";
import { Turns } from "./turns";
import { buildRamps, paintChips, showFailure, showStatus, syncSave, syncView } from "./view";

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
  private readonly parts: Parts;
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
  /** The photo a drag on the empty preview moves, and its focal point when the drag began. */
  private photoDrag: { from: Point; photo: CoverPhoto } | null = null;
  /** Whether a save is encoding, which holds "Use cover" down. */
  private busy = false;
  /** The sphere's earlier designs, where the page keeps designs at all. */
  private readonly history: EarlierDesigns | null;
  /** Every open, close and save takes a turn: a save fills the input only while its turn holds. */
  private readonly saves = new Turns();
  /** Every pick of an earlier design and every edit takes a turn: a pick applies only while its turn holds. */
  private readonly picks = new Turns();
  /** Every background change takes a turn: a photo still decoding yields to a later one. */
  private readonly backdrops = new Turns();
  /**
   * Every photo asked for takes a turn, and an earlier design or the photo
   * already on its tile skips one: only the latest becomes the photo.
   */
  private readonly photos = new Turns();
  /** The layer a drag on the preview moves, whatever gets selected meanwhile. */
  private dragged: Layer | null = null;
  /** The cover this designer last put in the input; any other file there drops the design. */
  private placed: File | null = null;

  private readonly actions: Record<string, (button: HTMLButtonElement) => void> = {
    "add-image": () => this.parts.imageInput.click(),
    "add-text": () => this.addText(nextSpot(this.design)),
    "new-layout": () => this.change({ seed: newSeed() }),
    "remove-layer": (button) => this.removeLayer(Number(button.dataset.index)),
    "replace-photo": () => this.parts.photoInput.click(),
    reroll: () => this.change(rerolled()),
    "select-layer": (button) => this.select(Number(button.dataset.index)),
    use: () => void this.use(),
    "use-design": (button) => void this.startFrom(Number(button.dataset.index)),
  };

  constructor(dialog: HTMLDialogElement, inputId: string) {
    this.parts = findParts(dialog, inputId);
    const url = dialog.dataset.designsUrl;
    this.history = this.parts.history && url ? new EarlierDesigns(this.parts.history, url) : null;
    buildRamps(this.parts);
    paintChips(this.parts);
    this.listen();
    this.wireFileInputs();
  }

  private listen(): void {
    const { dialog, lettering, stage } = this.parts;
    dialog.addEventListener("input", (event) => this.onInput(event));
    dialog.addEventListener("click", (event) => this.onClick(event));
    dialog.addEventListener("keydown", (event) => this.onKey(event));
    // NOTE: modal.ts wires close buttons at page load; this dialog arrives later.
    wireCloseButtons(dialog);
    dialog.addEventListener(MODAL_CLOSING, () => this.dismiss());
    new ResizeObserver(() => this.render()).observe(stage);
    wireStage(lettering, {
      drag: (moved) => this.drag(moved),
      over: (point) => this.tool === "select" && this.movable(point),
      pick: (point) => this.pickAt(point),
      place: (point) => this.placeAt(point),
      placing: () => this.tool === "text",
    });
    wireDrop(dialog, lettering, (files, where) => void this.take(files, where));
  }

  private wireFileInputs(): void {
    const { imageInput, inputId, photoInput } = this.parts;
    photoInput.addEventListener("change", () => {
      void this.addPhoto(photoInput.files?.[0]);
      photoInput.value = "";
    });
    imageInput.addEventListener("change", () => {
      void this.addImages([...(imageInput.files ?? [])]);
      // Clear it, so choosing the same file again still counts as a change.
      imageInput.value = "";
    });
    const cover = document.getElementById(inputId);
    if (cover instanceof HTMLInputElement)
      cover.addEventListener("change", () => this.forget(cover));
  }

  /** Drops any save in flight the moment the person leaves, however they leave. */
  private dismiss(): void {
    this.saves.skip();
  }

  async open(): Promise<void> {
    this.saves.skip();
    this.busy = false;
    this.tool = "select";
    this.sync();
    this.status("");
    await openModal(this.parts.dialog.id, { updateUrl: false });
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

  private async loadHistory(): Promise<void> {
    try {
      await this.history?.load();
    } catch (error) {
      console.warn("cover designer: earlier designs did not load", error);
      this.note(this.text("messageHistoryFailed"));
    }
  }

  /** Replaces the design with an earlier one; a picture that will not load is left out. */
  private async startFrom(index: number): Promise<void> {
    const fresh = this.picks.take();
    const opened = await this.history?.open(index);
    if (!opened || !fresh()) return;
    this.photos.skip();
    this.selected = -1;
    this.change(fromSaved(opened.earlier.design, opened.pictures));
    this.status(this.text("messageStarted").replace("{name}", opened.earlier.event));
  }

  private async startRenderer(): Promise<void> {
    const renderer = await sharedRenderer();
    if (renderer !== this.renderer) void renderer.lost.then(() => this.fail("messageLost"));
    this.renderer = renderer;
    this.parts.error.hidden = true;
    this.syncSave();
  }

  private text(key: Message): string {
    return message(this.parts, key);
  }

  /** A message about one file, with its name put in. */
  private aboutFile(key: Message, file: File): string {
    return this.text(key).replace("{name}", file.name);
  }

  private current(): Layer | undefined {
    return this.design.layers[this.selected];
  }

  private onInput(event: Event): void {
    const { target } = event;
    if (!(target instanceof HTMLInputElement)) return;
    // An edit outruns any earlier design still loading its pictures.
    this.picks.skip();
    const field = target.name.slice(this.parts.inputId.length + 1);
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
    this.backdrops.skip();
    if (value !== "photo") {
      Object.assign(this.design, { backdrop: "pattern", pattern: value as PatternId });
    } else if (this.design.photo) {
      this.photos.skip();
      this.design.backdrop = "photo";
    } else {
      this.parts.photoInput.click();
    }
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
    this.picks.skip();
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
    if (update.backdrop !== undefined) this.backdrops.skip();
    Object.assign(this.design, update);
    this.sync();
    this.render();
  }

  /** Puts a new layer on top and selects it. */
  private insert(layer: Layer): void {
    const { layers } = this.design;
    layers.push(layer);
    this.selected = layers.length - 1;
    this.useTool("select");
  }

  private addText(at: Point): void {
    if (isFull(this.design)) return;
    this.insert({ ...NEW_TEXT, ...at });
    this.parts.words.focus();
  }

  /** Dropped files: on the "Your image" tile, the background; elsewhere, images on the cover. */
  private async take(files: File[], where: DropZone): Promise<void> {
    this.picks.skip();
    if (where.zone === "photo") return this.addPhoto(files[0]);
    return this.addImages(files, where.zone === "preview" ? where.share : undefined);
  }

  /** Reads a picture, or says in the status line why the file is turned away. */
  private async read(file: File): Promise<HTMLImageElement | null> {
    if (!file.type.startsWith("image/")) {
      this.note(this.aboutFile("messageNotImage", file));
      return null;
    }
    try {
      const picture = await readPicture(file);
      this.note("");
      return picture;
    } catch (error) {
      console.warn(error);
      this.note(this.aboutFile("messageUnreadable", file));
      return null;
    }
  }

  /** Adds image files one by one, while there is room. */
  private async addImages(files: readonly File[], share?: Point): Promise<void> {
    for (const file of files) await this.addImage(file, share);
  }

  private async addImage(file: File, share?: Point): Promise<void> {
    if (isFull(this.design)) return;
    const picture = await this.read(file);
    // Another layer may have taken the last place while the file decoded.
    if (!picture || isFull(this.design)) return;
    this.insert(
      this.placeImage({ ...NEW_IMAGE, kind: "image", name: file.name, picture, x: 0, y: 0 }, share),
    );
  }

  /** Makes the file the background, centred until the preview is dragged. */
  private async addPhoto(file: File | undefined): Promise<void> {
    if (!file) return;
    const backdropHolds = this.backdrops.take();
    const latest = this.photos.take();
    const picture = await this.read(file);
    // A photo asked for later wins, whichever decodes first.
    if (picture && latest()) {
      this.usePhoto({ name: file.name, picture, x: 0.5, y: 0.5 }, backdropHolds());
    }
  }

  /** A background picked while the photo decoded stays; the photo then waits on its tile. */
  private usePhoto(photo: CoverPhoto, asBackdrop: boolean): void {
    this.change(asBackdrop ? { backdrop: "photo", photo } : { photo });
  }

  /** Centres an image on the drop point (shares of the preview), or puts it on the next free spot. */
  private placeImage(image: CoverImage, share?: Point): CoverImage {
    const { lettering } = this.parts;
    const spot = share
      ? placeCentred(lettering, imageBox(lettering, image), {
          x: share.x * lettering.width,
          y: share.y * lettering.height,
        })
      : nextSpot(this.design);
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
    const { dialog } = this.parts;
    const row = dialog.querySelector<HTMLButtonElement>(
      `[data-cover-designer-action="select-layer"][data-index="${this.selected}"]`,
    );
    (
      row ?? dialog.querySelector<HTMLButtonElement>('[data-cover-designer-action="add-text"]')
    )?.focus();
  }

  private select(index: number): void {
    this.selected = index;
    this.sync();
    this.render(false);
  }

  /** Whether a press here would move something: a layer, or the photo behind. */
  private movable(point: Point): boolean {
    return this.layerAt(point) >= 0 || backgroundPhoto(this.design) !== null;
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
    this.photoDrag = this.photoStart(index);
    return this.dragFrom !== null || this.photoDrag !== null;
  }

  /** The photo a drag moves, and where its focus starts: only a press on no layer moves it. */
  private photoStart(index: number): { from: Point; photo: CoverPhoto } | null {
    const photo = index < 0 ? backgroundPhoto(this.design) : null;
    return photo && { from: { x: photo.x, y: photo.y }, photo };
  }

  private drag(moved: Point): void {
    this.picks.skip();
    if (this.dragFrom) this.dragLayer(this.dragFrom, moved);
    else if (this.photoDrag) this.dragPhoto(this.photoDrag, moved);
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
      placeFor(this.parts.lettering, from, { x: from.x + moved.x, y: from.y + moved.y }),
    );
    this.sync();
    this.render(false);
  }

  private dragPhoto({ from, photo }: { from: Point; photo: CoverPhoto }, moved: Point): void {
    // A photo that finished decoding mid-drag replaced the one being moved.
    if (this.design.photo !== photo) {
      this.photoDrag = null;
      return;
    }
    Object.assign(photo, focusAfterDrag(this.parts.lettering, photo, from, moved));
    this.render(false);
  }

  private placeAt(point: Point): void {
    const ctx = this.parts.lettering.getContext("2d");
    if (!ctx) return;
    this.picks.skip();
    this.addText(placeTextAround(ctx, NEW_TEXT, this.text("textPlaceholder"), point));
  }

  private viewState() {
    const { busy, design, selected, tool } = this;
    return { busy, canSave: this.canSave(), design, selected, tool };
  }

  private sync(): void {
    syncView(this.parts, this.viewState());
  }

  private syncSave(): void {
    syncSave(this.parts, this.viewState());
  }

  /** Redraws on the next frame; `patterns` false when only the lettering changed. */
  private render(patterns = true): void {
    this.patternStale ||= patterns;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }

  private draw(): void {
    if (!this.parts.dialog.open) return;
    // Texts, images, the photo and the crop note need no GPU, so they stay live without one.
    this.boxes = drawLettering(this.parts, this.design, {
      placeholder: this.text("textPlaceholder"),
      selected: this.selected,
    });
    drawPhotoThumb(this.parts, this.design);
    if (this.patternStale && this.renderer?.alive()) {
      drawPatterns(this.parts, this.renderer, this.design);
      this.patternStale = false;
    }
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
    return backgroundPhoto(this.design) !== null || Boolean(this.renderer?.alive());
  }

  /** What the click saw is what gets saved, whatever changes during the encode. */
  private coverParts(): CoverParts {
    const photo = backgroundPhoto(this.design);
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
    const input = document.getElementById(this.parts.inputId);
    if (!(input instanceof HTMLInputElement) || !this.canSave()) return;
    const cover = this.coverParts();
    const kept = keptDesign(input, this.parts.dialog.dataset, this.design);
    const current = this.saves.take();
    this.busy = true;
    this.syncSave();
    this.status(this.text("messageSaving"));
    const [file, pictures] = await Promise.all([
      this.attempt(current, () => renderCoverFile(cover)),
      scaledPictures(kept),
    ]);
    if (this.stillWanted(current, file, cover.renderer)) {
      keepDesign(kept, pictures);
      this.fill(input, file);
    }
    this.settle(current);
  }

  /** Drops the kept design once the cover input holds a file this designer did not make. */
  private forget(input: HTMLInputElement): void {
    if (input.files?.[0] === this.placed) return;
    this.placed = null;
    dropDesign(input, this.parts.dialog.dataset);
  }

  /** Runs one save; on failure says so, unless the dialog has moved on since. */
  private async attempt(current: () => boolean, render: () => Promise<File>): Promise<File | null> {
    try {
      return await render();
    } catch (error) {
      console.error("cover designer: saving the image failed", error);
      if (current()) this.status(this.text("messageSaveFailed"));
      return null;
    }
  }

  /**
   * Whether a finished save still belongs in the input: it made a file, its
   * dialog is the one open (Cancel drops it), and the GPU it drew with survived.
   */
  private stillWanted(
    current: () => boolean,
    file: File | null,
    renderer: Renderer | null,
  ): file is File {
    // NOTE: a lost GPU device draws nothing and raises no error, so a save
    // made across the loss would hold the words alone.
    return file !== null && this.owns(current) && (renderer?.alive() ?? true);
  }

  /** Whether the save started in the dialog still open, with no open, close or save since. */
  private owns(current: () => boolean): boolean {
    return this.parts.dialog.open && current();
  }

  /** Hands the button back once the save is done, unless the dialog has moved on since. */
  private settle(current: () => boolean): void {
    if (!current()) return;
    this.busy = false;
    this.syncSave();
  }

  private fill(input: HTMLInputElement, file: File): void {
    // NOTE: set before the input's `change`, which drops any design not made here.
    this.placed = file;
    putCover(input, file);
    this.status("");
    closeModal(this.parts.dialog.id, { updateUrl: false });
  }

  private status(text: string): void {
    showStatus(this.parts, text);
  }

  /** A side note for the status line, held back while a save owns it: its outcome matters more. */
  private note(text: string): void {
    if (!this.busy) this.status(text);
  }

  private fail(key: Message): void {
    showFailure(this.parts, key);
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
