import { closeModal, MODAL_CLOSING, openModal, wireCloseButtons } from "../modal";
import {
  ANCHORS,
  backgroundPhoto,
  type Design,
  isFull,
  isTool,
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
import { isPatternId } from "./palettes";
import { findParts, type Message, message, type Parts } from "./parts";
import { type CoverPhoto, focusAfterDrag } from "./photo";
import { drawLettering, drawPatterns, drawPhotoThumb } from "./preview";
import { renderCoverFile, type Renderer, sharedRenderer, WORDS_FONT } from "./render";
import { fromSaved } from "./saved";
import { dropDesign, keepDesign, keptDesign, putCover, scaledPictures } from "./save";
import { wireStage } from "./stage";
import { type CoverText, isAlign, isTextColor, placeTextAround } from "./text";
import { Turns } from "./turns";
import { buildRamps, paintChips, showFailure, showStatus, syncSave, syncView } from "./view";
import { targetElement } from "../dom";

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

const typing = (target: EventTarget | null) =>
  target instanceof HTMLInputElement
    ? !["checkbox", "radio", "range"].includes(target.type)
    : target instanceof HTMLTextAreaElement;

const SHORTCUTS = new Map<string, Tool>([
  ["t", "text"],
  ["T", "text"],
  ["v", "select"],
  ["V", "select"],
]);

const ignoresKey = (event: KeyboardEvent) =>
  typing(event.target) || event.ctrlKey || event.metaKey || event.altKey;

const shortcutFor = (event: KeyboardEvent, tool: Tool) => {
  if (ignoresKey(event)) return;
  if (event.key === "Escape") return tool === "text" ? "select" : undefined;
  return SHORTCUTS.get(event.key);
};

class Designer {
  private readonly parts: Parts;
  private design: Design = structuredClone(STARTER);
  private renderer: Renderer | null = null;
  private frame = 0;
  private patternStale = true;
  private selected = -1;
  private tool: Tool = "select";
  private boxes: (Box | null)[] = [];
  private dragFrom: Box | null = null;
  private photoDrag: { from: Point; photo: CoverPhoto } | null = null;
  private busy = false;
  private readonly history: EarlierDesigns | null;
  private readonly saves = new Turns();
  private readonly picks = new Turns();
  private readonly backdrops = new Turns();
  private readonly photos = new Turns();
  private dragged: Layer | null = null;
  private placed: File | null = null;

  private readonly actions = new Map<string, (button: HTMLButtonElement) => void>(
    Object.entries({
      "add-image": () => this.parts.imageInput.click(),
      "add-text": () => this.addText(nextSpot(this.design)),
      "new-layout": () => this.change({ seed: newSeed() }),
      "remove-layer": (button) => this.removeLayer(Number(button.dataset.index)),
      "replace-photo": () => this.parts.photoInput.click(),
      reroll: () => this.change(rerolled()),
      "select-layer": (button) => this.select(Number(button.dataset.index)),
      use: () => void this.use(),
      "use-design": (button) => void this.startFrom(Number(button.dataset.index)),
    }),
  );

  constructor(dialog: HTMLDialogElement, inputId: string) {
    this.parts = findParts(dialog, inputId);
    const url = dialog.dataset.designsUrl;
    this.history = this.parts.history && url ? new EarlierDesigns(this.parts.history, url) : null;
    buildRamps(this.parts);
    paintChips(this.parts);
    this.listen();
    this.wireFileInputs();
  }

  private listen() {
    const { dialog, lettering, stage } = this.parts;
    dialog.addEventListener("input", (event) => this.onInput(event));
    dialog.addEventListener("click", (event) => this.onClick(event));
    dialog.addEventListener("keydown", (event) => this.onKey(event));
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

  private wireFileInputs() {
    const { imageInput, inputId, photoInput } = this.parts;
    photoInput.addEventListener("change", () => {
      void this.addPhoto(photoInput.files?.[0]);
      photoInput.value = "";
    });
    imageInput.addEventListener("change", () => {
      void this.addImages([...(imageInput.files ?? [])]);
      imageInput.value = "";
    });
    const cover = document.getElementById(inputId);
    if (cover instanceof HTMLInputElement)
      cover.addEventListener("change", () => this.forget(cover));
  }

  private dismiss() {
    this.saves.skip();
  }

  async open() {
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

  private async loadHistory() {
    try {
      await this.history?.load();
    } catch (error) {
      console.warn("cover designer: earlier designs did not load", error);
      this.note(this.text("messageHistoryFailed"));
    }
  }

  private async startFrom(index: number) {
    const fresh = this.picks.take();
    const opened = await this.history?.open(index);
    if (!opened || !fresh()) return;
    this.photos.skip();
    this.selected = -1;
    this.change(fromSaved(opened.earlier.design, opened.pictures));
    this.status(this.text("messageStarted").replace("{name}", opened.earlier.event));
  }

  private async startRenderer() {
    const renderer = await sharedRenderer();
    if (renderer !== this.renderer) void renderer.lost.then(() => this.fail("messageLost"));
    this.renderer = renderer;
    this.parts.error.hidden = true;
    this.syncSave();
  }

  private text(key: Message) {
    return message(this.parts, key);
  }

  private aboutFile(key: Message, file: File) {
    return this.text(key).replace("{name}", file.name);
  }

  private current() {
    return this.design.layers[this.selected];
  }

  private onInput(event: Event) {
    const { target } = event;
    if (!(target instanceof HTMLInputElement)) return;
    this.picks.skip();
    const field = target.name.slice(this.parts.inputId.length + 1);
    this.apply(field, target);
    this.sync();
    this.render(!LAYER_FIELDS.has(field));
  }

  private apply(field: string, target: HTMLInputElement) {
    const { design } = this;
    const { value } = target;
    const updates = new Map<string, () => void>(
      Object.entries({
        accent: () =>
          Object.assign(design, { custom: { ...design.custom, accent: value }, palette: "custom" }),
        align: () => isAlign(value) && this.edit({ align: value }),
        amount: () => (design.amount = Number(value)),
        anchor: () => this.edit({ ...ANCHORS[value] }),
        angle: () => (design.angle = Number(value)),
        color: () => isTextColor(value) && this.edit({ color: value }),
        density: () => (design.density = Number(value)),
        ground: () =>
          Object.assign(design, { custom: { ...design.custom, ground: value }, palette: "custom" }),
        "image-plate": () => this.edit({ plate: target.checked }),
        "image-size": () => this.edit({ size: Number(value) }),
        palette: () => (design.palette = value),
        pattern: () => this.choose(value),
        plate: () => this.edit({ plate: target.checked }),
        "text-size": () => this.edit({ size: Number(value) }),
        tool: () => isTool(value) && (this.tool = value),
        words: () => {
          this.edit({ value });
          this.loadGlyphs(value);
        },
      }),
    );
    updates.get(field)?.();
  }

  private choose(value: string) {
    this.backdrops.skip();
    if (isPatternId(value)) {
      Object.assign(this.design, { backdrop: "pattern", pattern: value });
    } else if (this.design.photo) {
      this.photos.skip();
      this.design.backdrop = "photo";
    } else {
      this.parts.photoInput.click();
    }
  }

  private edit(update: Partial<CoverImage> | Partial<CoverText>) {
    const layer = this.current();
    if (layer) Object.assign(layer, update);
  }

  private onClick(event: Event) {
    const button = targetElement(event)?.closest<HTMLButtonElement>("[data-cover-designer-action]");
    if (!button) return;
    this.picks.skip();
    this.actions.get(button.dataset.coverDesignerAction ?? "")?.(button);
  }

  private onKey(event: KeyboardEvent) {
    const tool = shortcutFor(event, this.tool);
    if (!tool) return;
    if (event.key === "Escape") event.preventDefault();
    this.useTool(tool);
  }

  private useTool(tool: Tool) {
    this.tool = tool;
    this.sync();
    this.render(false);
  }

  private change(update: Partial<Design>) {
    if (update.backdrop !== undefined) this.backdrops.skip();
    Object.assign(this.design, update);
    this.sync();
    this.render();
  }

  private insert(layer: Layer) {
    const { layers } = this.design;
    layers.push(layer);
    this.selected = layers.length - 1;
    this.useTool("select");
  }

  private addText(at: Point) {
    if (isFull(this.design)) return;
    this.insert({ ...NEW_TEXT, ...at });
    this.parts.words.focus();
  }

  private async take(files: File[], where: DropZone) {
    this.picks.skip();
    if (where.zone === "photo") return this.addPhoto(files[0]);
    return this.addImages(files, where.zone === "preview" ? where.share : undefined);
  }

  private async read(file: File) {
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

  private async addImages(files: readonly File[], share?: Point) {
    for (const file of files) await this.addImage(file, share);
  }

  private async addImage(file: File, share?: Point) {
    if (isFull(this.design)) return;
    const picture = await this.read(file);
    if (!picture || isFull(this.design)) return;
    this.insert(
      this.placeImage({ ...NEW_IMAGE, kind: "image", name: file.name, picture, x: 0, y: 0 }, share),
    );
  }

  private async addPhoto(file: File | undefined) {
    if (!file) return;
    const backdropHolds = this.backdrops.take();
    const latest = this.photos.take();
    const picture = await this.read(file);
    if (picture && latest()) {
      this.usePhoto({ name: file.name, picture, x: 0.5, y: 0.5 }, backdropHolds());
    }
  }

  private usePhoto(photo: CoverPhoto, asBackdrop: boolean) {
    this.change(asBackdrop ? { backdrop: "photo", photo } : { photo });
  }

  private placeImage(image: CoverImage, share?: Point) {
    const { lettering } = this.parts;
    const spot = share
      ? placeCentred(lettering, imageBox(lettering, image), {
          x: share.x * lettering.width,
          y: share.y * lettering.height,
        })
      : nextSpot(this.design);
    return { ...image, ...spot };
  }

  private removeLayer(index: number) {
    const { layers } = this.design;
    layers.splice(index, 1);
    if (this.selected >= index)
      this.selected = Math.min(Math.max(this.selected - 1, 0), layers.length - 1);
    this.sync();
    this.render(false);
    this.focusAfterRemoval();
  }

  private focusAfterRemoval() {
    const { dialog } = this.parts;
    const row = dialog.querySelector<HTMLButtonElement>(
      `[data-cover-designer-action="select-layer"][data-index="${this.selected}"]`,
    );
    (
      row ?? dialog.querySelector<HTMLButtonElement>('[data-cover-designer-action="add-text"]')
    )?.focus();
  }

  private select(index: number) {
    this.selected = index;
    this.sync();
    this.render(false);
  }

  private movable(point: Point) {
    return this.layerAt(point) >= 0 || backgroundPhoto(this.design) !== null;
  }

  private layerAt(point: Point) {
    return this.boxes.findLastIndex((box) => box !== null && contains(box, point));
  }

  private pickAt(point: Point) {
    const index = this.layerAt(point);
    this.select(index);
    this.dragged = this.design.layers[index] ?? null;
    this.dragFrom = this.boxes[index] ?? null;
    this.photoDrag = this.photoStart(index);
    return this.dragFrom !== null || this.photoDrag !== null;
  }

  private photoStart(index: number) {
    const photo = index < 0 ? backgroundPhoto(this.design) : null;
    return photo && { from: { x: photo.x, y: photo.y }, photo };
  }

  private drag(moved: Point) {
    this.picks.skip();
    if (this.dragFrom) this.dragLayer(this.dragFrom, moved);
    else if (this.photoDrag) this.dragPhoto(this.photoDrag, moved);
  }

  private dragLayer(from: Box, moved: Point) {
    const layer = this.dragged;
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

  private dragPhoto({ from, photo }: { from: Point; photo: CoverPhoto }, moved: Point) {
    if (this.design.photo !== photo) {
      this.photoDrag = null;
      return;
    }
    Object.assign(photo, focusAfterDrag(this.parts.lettering, photo, from, moved));
    this.render(false);
  }

  private placeAt(point: Point) {
    const ctx = this.parts.lettering.getContext("2d");
    if (!ctx) return;
    this.picks.skip();
    this.addText(placeTextAround(ctx, NEW_TEXT, this.text("textPlaceholder"), point));
  }

  private viewState() {
    const { busy, design, selected, tool } = this;
    return { busy, canSave: this.canSave(), design, selected, tool };
  }

  private sync() {
    syncView(this.parts, this.viewState());
  }

  private syncSave() {
    syncSave(this.parts, this.viewState());
  }

  private render(patterns = true) {
    this.patternStale ||= patterns;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }

  private draw() {
    if (!this.parts.dialog.open) return;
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

  private loadGlyphs(text: string) {
    document.fonts.load(WORDS_FONT, text).then(
      () => this.render(false),
      (error) => console.warn("cover designer: Outfit did not load", error),
    );
  }

  private canSave() {
    return backgroundPhoto(this.design) !== null || Boolean(this.renderer?.alive());
  }

  private coverParts() {
    const photo = backgroundPhoto(this.design);
    return {
      layers: this.design.layers.map((layer) => ({ ...layer })),
      photo: photo ? { ...photo } : null,
      renderer: photo ? null : this.renderer,
      settings: settingsOf(this.design),
    };
  }

  private async use() {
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

  private forget(input: HTMLInputElement) {
    if (input.files?.[0] === this.placed) return;
    this.placed = null;
    dropDesign(input, this.parts.dialog.dataset);
  }

  private async attempt(current: () => boolean, render: () => Promise<File>) {
    try {
      return await render();
    } catch (error) {
      console.error("cover designer: saving the image failed", error);
      if (current()) this.status(this.text("messageSaveFailed"));
      return null;
    }
  }

  private stillWanted(
    current: () => boolean,
    file: File | null,
    renderer: Renderer | null,
  ): file is File {
    return file !== null && this.owns(current) && (renderer?.alive() ?? true);
  }

  private owns(current: () => boolean) {
    return this.parts.dialog.open && current();
  }

  private settle(current: () => boolean) {
    if (!current()) return;
    this.busy = false;
    this.syncSave();
  }

  private fill(input: HTMLInputElement, file: File) {
    this.placed = file;
    putCover(input, file);
    this.status("");
    closeModal(this.parts.dialog.id, { updateUrl: false });
  }

  private status(text: string) {
    showStatus(this.parts, text);
  }

  private note(text: string) {
    if (!this.busy) this.status(text);
  }

  private fail(key: Message) {
    showFailure(this.parts, key);
    this.syncSave();
  }
}

const designers = new Map<string, Designer>();

const liveDesigner = (inputId: string) =>
  document.getElementById(`cover-designer-${inputId}`)?.isConnected
    ? designers.get(inputId)
    : undefined;

const mountDesigner = (inputId: string) => {
  const template = document.querySelector<HTMLTemplateElement>(
    `template[data-cover-designer-template="${CSS.escape(inputId)}"]`,
  );
  const dialog = template?.content.firstElementChild?.cloneNode(true);
  if (!(dialog instanceof HTMLDialogElement)) return;
  document.getElementById(dialog.id)?.remove();
  document.body.append(dialog);
  const designer = new Designer(dialog, inputId);
  designers.set(inputId, designer);
  return designer;
};

/** Opens the designer for the file input `inputId`, mounting its dialog the first time. */
export const openDesigner = (inputId: string) =>
  (liveDesigner(inputId) ?? mountDesigner(inputId))?.open();
