/**
 * Files dragged onto the cover designer. Anywhere in the dialog they are taken
 * in, so the browser does not open them in place of the page. Where they land
 * says what they become: on the "Your image" tile, the background; on the
 * preview, a layer at the drop point; elsewhere, a layer on the next free spot.
 * The target under the pointer rings while a file hovers over it.
 */
import { type Point } from "./geometry";

/**
 * Where a drop landed: the "Your image" tile, elsewhere in the dialog, or the
 * preview, with the point as shares of its width and height, so a resize while
 * the file decodes does not move it.
 */
export type DropZone = { share: Point; zone: "preview" } | { zone: "dialog" | "photo" };

const shareOf = (canvas: HTMLCanvasElement, event: MouseEvent): Point => {
  const box = canvas.getBoundingClientRect();
  return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
};

const carriesFiles = (event: DragEvent): boolean =>
  event.dataTransfer?.types.includes("Files") ?? false;

const zoneOf = (target: EventTarget | null): HTMLElement | null =>
  target instanceof Element ? target.closest<HTMLElement>("[data-cover-designer-drop]") : null;

export const wireDrop = (
  dialog: HTMLElement,
  canvas: HTMLCanvasElement,
  take: (files: File[], where: DropZone) => void,
): void => {
  const zones = [...dialog.querySelectorAll<HTMLElement>("[data-cover-designer-drop]")];
  const ring = (lit: HTMLElement | null): void => {
    for (const zone of zones) zone.dataset.dropping = String(zone === lit);
  };
  const whereOf = (event: DragEvent): DropZone => {
    const zone = zoneOf(event.target)?.dataset.coverDesignerDrop;
    if (zone === "preview") return { share: shareOf(canvas, event), zone };
    return { zone: zone === "photo" ? "photo" : "dialog" };
  };
  dialog.addEventListener("dragover", (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    ring(zoneOf(event.target));
  });
  dialog.addEventListener("dragleave", (event) => {
    if (!zoneOf(event.relatedTarget)) ring(null);
  });
  dialog.addEventListener("drop", (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    ring(null);
    take([...(event.dataTransfer?.files ?? [])], whereOf(event));
  });
};
